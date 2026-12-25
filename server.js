import express from 'express'
import { DatabaseSync } from 'node:sqlite'
import {
  randomBytes,
  randomUUID,
  scrypt,
  createHash,
  timingSafeEqual,
} from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { profile, tools, run, status } from './commerce.js'
import { respond } from './genie.js'

const app = express()
const db = new DatabaseSync(process.env.DB_PATH || 'twiggy.sqlite')
db.exec(
  'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,state TEXT); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT,expires INTEGER)',
)
const hash = (t) => createHash('sha256').update(t).digest('hex')
const get = (id) =>
  JSON.parse(db.prepare('SELECT state FROM users WHERE id=?').get(id).state)
function mutate(id, fn, turn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const s = get(id)
    if (turn && turn.revision !== (s.revision ?? 0))
      throw Error(
        'Your cart or profile changed. Review the current cart and retry.',
      )
    const result = fn(s)
    s.revision = (s.revision ?? 0) + 1
    db.prepare('UPDATE users SET state=? WHERE id=?').run(JSON.stringify(s), id)
    db.exec('COMMIT')
    if (turn) turn.revision = s.revision
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
function register(p, email = null, password = null) {
  const id = randomUUID()
  db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(
    id,
    email,
    password,
    JSON.stringify({ profile: profile.parse(p), orders: [], lines: [] }),
  )
  return id
}
function session(id) {
  const token = randomBytes(32).toString('hex')
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(
    hash(token),
    id,
    Date.now() + 86400000,
  )
  return { token }
}
const message = (e) =>
  e instanceof z.ZodError ? 'Check input fields and quantities.' : e.message
app.use(express.json({ limit: '24kb' }), express.static('public'))
app.get('/health', (_, res) => res.json({ ok: true }))
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.headers.host
  )
    return res.sendStatus(403)
  next()
})
app.post('/api/eval/token', (req, res) => res.json(session(register(req.body))))
app.post(['/api/signup', '/api/login'], async (req, res) => {
  const email = z.string().email().max(180).parse(req.body.email).toLowerCase()
  const password = z.string().min(8).max(128).parse(req.body.password)
  const user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
  const salt = user?.password.split('.')[0] ?? randomUUID()
  const key = await promisify(scrypt)(password, salt, 64)
  if (req.path.endsWith('signup') && !user)
    return res.json(
      session(
        register(req.body.profile, email, salt + '.' + key.toString('hex')),
      ),
    )
  if (
    !user ||
    req.path.endsWith('signup') ||
    !timingSafeEqual(key, Buffer.from(user.password.split('.')[1], 'hex'))
  )
    return res
      .status(401)
      .json({ error: 'Invalid login or email already registered.' })
  res.json(session(user.id))
})
app.use((req, res, next) => {
  req.token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]
  req.uid =
    req.token &&
    db
      .prepare('SELECT uid FROM sessions WHERE hash=? AND expires>?')
      .get(hash(req.token), Date.now())?.uid
  if (!req.uid) return res.status(401).json({ error: 'Sign in again.' })
  next()
})
app.post('/api/logout', (req, res) => {
  db.prepare('DELETE FROM sessions WHERE hash=?').run(hash(req.token))
  res.json({})
})
app.get('/api/me', (req, res) => {
  const s = get(req.uid),
    o = s.orders[0]
  res.json({
    profile: s.profile,
    cart: run(s, 'view_cart', {}),
    latest: o && { ...o, status: status(o) },
  })
})
app.put('/api/profile', (req, res) =>
  res.json(
    mutate(req.uid, (s) => {
      Object.assign(s, {
        profile: profile.parse(req.body),
        lines: [],
        pending: null,
        offer: null,
        constraints: {},
      })
      return s.profile
    }),
  ),
)
const reads = new Set([
  'search_restaurants',
  'get_menu',
  'view_cart',
  'track_order',
])
function execute(uid, name, args, turn) {
  if (reads.has(name)) return run(get(uid), name, args)
  return mutate(uid, (s) => run(s, name, args), turn)
}
for (const name of Object.keys(tools))
  app.post('/api/' + name, (req, res) =>
    res.json(execute(req.uid, name, req.body ?? {})),
  )
function createMcp(uid, turn) {
  const mcp = new McpServer({ name: 'twiggy', version: '1.0.0' })
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(
    tools,
  )) {
    mcp.registerTool(
      name,
      {
        description,
        inputSchema: z.object(inputSchema).strict(),
        outputSchema: z.object(outputSchema),
      },
      (args) => {
        try {
          const data = execute(uid, name, args, turn)
          return {
            content: [{ type: 'text', text: JSON.stringify(data) }],
            structuredContent: data,
          }
        } catch (e) {
          return {
            isError: true,
            content: [{ type: 'text', text: message(e) }],
          }
        }
      },
    )
  }
  return mcp
}
app.post('/mcp', async (req, res) => {
  const mcp = createMcp(req.uid)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => mcp.close().catch(() => {}))
  await mcp.connect(transport)
  await transport.handleRequest(req, res, req.body)
})
app.all('/mcp', (_, res) => res.sendStatus(405))
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  let last = ''
  function tick() {
    const o = get(req.uid).orders[0]
    const data = JSON.stringify(o ? { ...o, status: status(o) } : null)
    res.write(data === last ? ': tick\n\n' : 'data: ' + data + '\n\n')
    last = data
  }
  tick()
  const timer = setInterval(tick, 2000)
  res.on('close', () => clearInterval(timer))
})
const busy = new Set()
app.post('/api/chat', async (req, res) => {
  const text = z.string().trim().min(1).max(500).parse(req.body.text)
  if (busy.has(req.uid))
    return res.status(409).json({ error: 'Please wait for the last reply.' })
  busy.add(req.uid)
  res.set({ 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
  const send = (data) => res.write(JSON.stringify(data) + '\n')
  const client = new Client({ name: 'genie', version: '1.0.0' })
  try {
    const state = get(req.uid)
    const turn = { revision: state.revision ?? 0 }
    const mcp = createMcp(req.uid, turn)
    const [local, remote] = InMemoryTransport.createLinkedPair()
    await mcp.connect(remote)
    await client.connect(local)
    const call = async (name, args = {}) => {
      send({ tool: name, args: name === 'place_order' ? {} : args })
      const result = await client.callTool({ name, arguments: args })
      if (result.isError) throw Error(result.content[0].text)
      return result.structuredContent
    }
    if (state.offer)
      mutate(
        req.uid,
        (s) => {
          s.offer = null
        },
        turn,
      )
    const out = await respond(text, state, call, req.body.confirmation_id)
    if (out.offer)
      mutate(
        req.uid,
        (s) => {
          s.offer = out.offer
        },
        turn,
      )
    send({ kind: out.kind, preview: out.preview, order: out.order })
    for (const chunk of out.text.match(/\S+\s*/g) || []) {
      send({ text: chunk })
      if (process.env.DB_PATH !== ':memory:')
        await new Promise((resolve) => setTimeout(resolve, 18))
    }
  } catch (e) {
    send({ kind: 'error', text: message(e) })
  } finally {
    busy.delete(req.uid)
    res.end()
    await client.close()
  }
})
app.use((err, req, res, next) =>
  res.status(400).json({
    error:
      err instanceof z.ZodError
        ? message(err)
        : 'Invalid request or unavailable action.',
  }),
)
export const server = app.listen(
  Number(process.env.PORT ?? 3000),
  '0.0.0.0',
  () => console.log('Twiggy on port', server.address().port),
)
