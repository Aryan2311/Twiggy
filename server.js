import express from 'express'
import { openStorage } from './src/storage/database.js'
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
import { profile, tools, run, status } from './src/commerce/operations.js'
import { respond } from './src/agent/genie.js'

const app = express()
const storage = await openStorage()
const { get, mutate } = storage
const hash = (t) => createHash('sha256').update(t).digest('hex')
async function register(p, email = null, password = null) {
  const id = randomUUID()
  await storage.addUser(id, email, password, {
    profile: profile.parse(p),
    orders: [],
    lines: [],
  })
  return id
}
async function session(id) {
  const token = randomBytes(32).toString('hex')
  await storage.addSession(hash(token), id, Date.now() + 86400000)
  return { token }
}
const message = (e) =>
  e instanceof z.ZodError ? 'Check input fields and quantities.' : e.message
app.use(express.json({ limit: '24kb' }), express.static('public'))
app.get('/', (_, res) => res.redirect('/index.html'))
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
app.post('/api/eval/token', async (req, res) =>
  res.json(await session(await register(req.body))),
)
app.post(['/api/signup', '/api/login'], async (req, res) => {
  const email = z.string().email().max(180).parse(req.body.email).toLowerCase()
  const password = z.string().min(8).max(128).parse(req.body.password)
  const user = await storage.findUser(email)
  const salt = user?.password.split('.')[0] ?? randomUUID()
  const key = await promisify(scrypt)(password, salt, 64)
  if (req.path.endsWith('signup') && !user)
    return res.json(
      await session(
        await register(
          req.body.profile,
          email,
          salt + '.' + key.toString('hex'),
        ),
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
  res.json(await session(user.id))
})
// The invite is an add-only capability. Never return the host's cart object,
// profile, address, order history or checkout credentials to this endpoint.
app.post('/api/group/guest', async (req, res) => {
  const { invite, dish_id, quantity } = z
    .object({
      invite: z.string().regex(/^[0-9a-f-]{36}\.[a-f0-9]{64}$/),
      dish_id: z.string().min(1).max(64).optional(),
      quantity: z.number().int().min(1).max(10).default(1),
    })
    .strict()
    .parse(req.body)
  const [id, secret] = invite.split('.')
  const valid = (s) =>
    s.group?.expires > Date.now() && s.group.digest === hash(secret)
  function view(s) {
    if (!valid(s)) throw Error('Closed')
    const cart = run(s, 'view_cart', {})
    const { restaurant_id } = cart.items[0]
    const { dish_query, ...filters } = s.constraints || {}
    const { dishes } = run(s, 'get_menu', { ...filters, restaurant_id })
    const remaining =
      Math.min(s.profile.budget ?? Infinity, filters.max_price ?? Infinity) -
      cart.total
    return {
      restaurant: cart.restaurant,
      expires: s.group.expires,
      total: cart.total,
      items: cart.items.map(({ name, quantity, price }) => ({
        name,
        quantity,
        price,
      })),
      dishes: dishes
        .filter((d) => d.price <= remaining)
        .map(({ id, name, price, allergens, veg_type, jain_friendly }) => ({
          id,
          name,
          price,
          allergens,
          veg_type,
          jain_friendly,
        })),
    }
  }
  try {
    const s = await get(id)
    if (!valid(s)) throw Error('Closed')
    if (!dish_id) return res.json(view(s))
    const result = await mutate(id, (current) => {
      if (!valid(current)) throw Error('Closed')
      run(current, 'add_to_cart', { action: 'add', dish_id, quantity })
      return view(current)
    })
    res.json(result)
  } catch {
    res.status(400).json({
      error:
        'Link closed or item unavailable within the host’s limits. Refresh to check.',
    })
  }
})
app.use(async (req, res, next) => {
  req.token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1]
  req.uid = req.token && (await storage.authenticate(hash(req.token)))
  if (!req.uid) return res.status(401).json({ error: 'Sign in again.' })
  next()
})
app.post('/api/logout', async (req, res) => {
  await storage.logout(hash(req.token))
  res.json({})
})
app.post('/api/group', async (req, res) => {
  const { action } = z
    .object({ action: z.enum(['start', 'end']) })
    .strict()
    .parse(req.body)
  res.json(
    await mutate(req.uid, (s) => {
      if (action === 'end') {
        delete s.group
        return {}
      }
      if (!s.lines.length) throw Error('Pick a dish first')
      const secret = randomBytes(32).toString('hex')
      s.group = { digest: hash(secret), expires: Date.now() + 30 * 60 * 1000 }
      return { invite: req.uid + '.' + secret, expires: s.group.expires }
    }),
  )
})
app.get('/api/me', async (req, res) => {
  const s = await get(req.uid),
    o = s.orders[0]
  res.json({
    profile: s.profile,
    groupExpires: s.group?.expires > Date.now() ? s.group.expires : null,
    revision: s.revision ?? 0,
    cart: run(s, 'view_cart', {}),
    latest: o && { ...o, status: status(o) },
  })
})
app.put('/api/profile', async (req, res) =>
  res.json(
    await mutate(req.uid, (s) => {
      Object.assign(s, {
        profile: profile.parse(req.body),
        group: null,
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
async function execute(uid, name, args, turn) {
  if (reads.has(name)) return run(await get(uid), name, args)
  return mutate(uid, (s) => run(s, name, args), turn)
}
for (const name of Object.keys(tools))
  app.post('/api/' + name, async (req, res) =>
    res.json(await execute(req.uid, name, req.body ?? {})),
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
      async (args) => {
        try {
          const data = await execute(uid, name, args, turn)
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
  let timer
  const until = Date.now() + 55000
  async function tick() {
    try {
      const o = (await get(req.uid)).orders[0]
      if (res.destroyed) return
      const data = JSON.stringify(o ? { ...o, status: status(o) } : null)
      res.write(data === last ? ': tick\n\n' : 'data: ' + data + '\n\n')
      last = data
      if (Date.now() >= until) return res.end()
      timer = setTimeout(
        tick,
        o && !['CANCELLED', 'DELIVERED'].includes(status(o)) ? 2000 : 12000,
      )
    } catch {
      res.end()
    }
  }
  res.on('close', () => clearTimeout(timer))
  void tick()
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
    const state = await get(req.uid)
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
      await mutate(
        req.uid,
        (s) => {
          s.offer = null
        },
        turn,
      )
    const out = await respond(text, state, call, req.body.confirmation_id)
    if (out.kind === 'declined' && state.pending)
      await mutate(
        req.uid,
        (s) => {
          s.pending = null
        },
        turn,
      )
    if (out.offer)
      await mutate(
        req.uid,
        (s) => {
          s.offer = out.offer
        },
        turn,
      )
    send({
      kind: out.kind,
      preview: out.preview,
      order: out.order,
      choices: out.choices,
      choicePrompt: out.choicePrompt,
      offline: out.offline,
    })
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
export default app
export const server = process.env.VERCEL
  ? null
  : app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () =>
      console.log('Twiggy on port', server.address().port),
    )

server?.once('close', () => storage.close())
