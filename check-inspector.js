import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { randomUUID } from 'node:crypto'

// Run the actual Inspector CLI from npm exec's temporary installation.
const cli = process.env.PATH.split(delimiter)
  .map((bin) =>
    join(
      bin,
      '..',
      '@modelcontextprotocol',
      'inspector',
      'clients',
      'mcpdo',
      'build',
      'mcp-bin.js',
    ),
  )
  .find(existsSync)
assert(cli, 'Use npm run check:inspector')
const base = new URL(process.argv[2] || 'https://twiggy-rho.vercel.app')
assert(
  base.origin === 'https://twiggy-rho.vercel.app' ||
    base.hostname === '127.0.0.1',
)
const endpoint = new URL('/mcp', base).href
const name = 'twiggy-' + randomUUID()
const dir = mkdtempSync(join(tmpdir(), 'twiggy-'))
const config = join(dir, 'client.json')
function inspector(...args) {
  const r = spawnSync(
    process.execPath,
    [
      cli,
      '--format',
      'json',
      '--config',
      config,
      '--stored-auth-only',
      ...args,
    ],
    { encoding: 'utf8', timeout: 45000, maxBuffer: 4000000 },
  )
  // Inspector uses exit 5 for an MCP tool that returned isError.
  if (r.status === 5) {
    for (const stream of [r.stdout, r.stderr]) {
      let error
      try {
        error = JSON.parse(stream)
      } catch {
        continue
      }
      if (error.isError) return error
    }
  }
  if (r.status !== 0) {
    console.log('Inspector exit', r.status, r.error?.code)
    throw Error('Inspector failed at ' + (args[3] ?? args[0]))
  }
  try {
    return r.stdout.trim() ? JSON.parse(r.stdout) : {}
  } catch {
    throw Error('Inspector returned an unexpected response format')
  }
}
async function post(path, body, headers = {}) {
  return fetch(new URL(path, base), {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
}
let token,
  connected = false
try {
  assert.equal((await post('/mcp', {})).status, 401)
  const auth = await post('/api/eval/token', {
    city: 'Bengaluru',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 300,
  })
  assert(auth.ok)
  token = (await auth.json()).token
  assert(token)
  writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        [name]: {
          type: 'http',
          url: endpoint,
          headers: { Authorization: 'Bearer ' + token },
        },
      },
    }),
    { mode: 0o600 },
  )
  inspector('connect', '--server', name)
  connected = true
  const run = (...args) => inspector('--connection', name, ...args)
  const { tools } = run('tools/list')
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_to_cart',
    'cancel_order',
    'get_menu',
    'place_order',
    'preview_order',
    'search_restaurants',
    'track_order',
    'view_cart',
  ])
  assert(
    tools.every(
      (t) =>
        t.inputSchema?.type === 'object' && t.outputSchema?.type === 'object',
    ),
  )
  console.log(
    'Inspector discovered eight typed tools. Anonymous access returned 401.',
  )
  function call(tool, args = {}, reject = false) {
    const result = run('tools/call', tool, JSON.stringify(args))
    assert.equal(Boolean(result.isError), reject, tool)
    if (reject) assert(result.content.some((c) => /confirmation/i.test(c.text)))
    if (!reject) assert(result.structuredContent, tool)
    return result.structuredContent
  }
  const { dishes } = call('search_restaurants', {
    veg: true,
    max_price: 299,
    max_eta: 30,
    min_spice: 4,
    exclude_allergens: ['peanut'],
  })
  assert(dishes.length)
  assert(
    dishes.every(
      (d) =>
        d.veg_type === 'veg' &&
        d.price < 300 &&
        d.eta_minutes <= 30 &&
        d.spice_level >= 4 &&
        !d.allergens.includes('peanut'),
    ),
  )
  const dish = dishes[0]
  const menu = call('get_menu', { restaurant_id: dish.restaurant_id })
  assert(menu.dishes.some((d) => d.id === dish.id))
  call('add_to_cart', { dish_id: dish.id })
  assert.equal(call('view_cart').total, dish.price)
  call('place_order', { confirmation_id: randomUUID() }, true)
  console.log('Filtered menu, cart and invalid approval rejection passed.')
  const preview = call('preview_order')
  assert(preview.confirmation_id && preview.expires_at > Date.now())
  assert.equal(preview.items.length, 1)
  assert.equal(preview.items[0].id, dish.id)
  assert.equal(preview.total, dish.price)
  console.log(
    'Preview:',
    dish.name,
    preview.total,
    'INR',
    preview.eta_minutes,
    'min',
  )
  if (process.argv.includes('--simulate')) {
    // Synthetic demo account only. Never reuse an existing user or cart.
    const { order } = call('place_order', {
      confirmation_id: preview.confirmation_id,
    })
    const ref = { order_id: order.order_id }
    assert.equal(call('track_order', ref).order_id, order.order_id)
    assert.equal(call('cancel_order', ref).status, 'CANCELLED')
    assert.equal(call('view_cart').total, 0)
    console.log('Demo order placed, tracked and cancelled. Cart empty.')
  }
} finally {
  try {
    if (connected) inspector('disconnect', name)
  } finally {
    try {
      if (existsSync(config)) unlinkSync(config)
      rmdirSync(dir)
    } finally {
      if (token) {
        const headers = { Authorization: 'Bearer ' + token }
        assert((await post('/api/logout', {}, headers)).ok)
        assert.equal((await post('/mcp', {}, headers)).status, 401)
        console.log('Session revoked. Reuse returned 401.')
      }
    }
  }
}
