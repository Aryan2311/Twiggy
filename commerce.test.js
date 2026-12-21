import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run, status } from './commerce.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const profile = { diet: 'veg', city: 'Bengaluru', allergens: ['peanut'] }
const fresh = () => ({ profile, lines: [], orders: [] })
test('diet, allergens, closed restaurant, city and total enforced on mutation', () => {
  const s = fresh()
  for (const dish_id of ['D0002', 'D0010', 'D0301', 'D0026'])
    assert.throws(() => run(s, 'add_to_cart', { dish_id }))
  s.profile = { ...profile, budget: 400 }
  run(s, 'add_to_cart', { dish_id: 'D0001' })
  assert.throws(() => run(s, 'add_to_cart', { dish_id: 'D0001' }))
  assert.equal(run(s, 'view_cart', {}).total, 343)
})
test('confirmation expiry, ownership, edits, double approval, replay and simulator', () => {
  const s = fresh()
  const add = () =>
    run(s, 'add_to_cart', { dish_id: 'D0001', quantity: 6, action: 'replace' })
  const preview = () => run(s, 'preview_order', {}, 0)
  const place = (p, now = 1, user = s) =>
    run(user, 'place_order', { confirmation_id: p.confirmation_id }, now)
  add()
  const p = preview()
  assert.throws(() => place(p, 300000))
  assert.throws(() => place(p, 1, fresh()))
  add()
  assert.throws(() => place(p))
  const first = preview(),
    second = place(first).second_preview
  assert.equal(s.orders.length, 0)
  assert.throws(() => place(first))
  const { order } = place(second)
  assert.throws(() => place(second))
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((n) => status(order, 1 + n * 15000)),
    ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  )
  assert.throws(() =>
    run(s, 'cancel_order', { order_id: order.order_id }, 50000),
  )
  assert.equal(
    run(s, 'cancel_order', { order_id: order.order_id }, 100).status,
    'CANCELLED',
  )
})
test('HTTP auth, real MCP SDK discovery, cart isolation and multi-turn confirmation', async (t) => {
  process.env.PORT = '0'
  process.env.DB_PATH = ':memory:'
  const { server } = await import('./server.js')
  await new Promise((r) => server.on('listening', r))
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const post = (path, body, token) =>
    fetch(base + path, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  assert.equal((await post('/mcp', {})).status, 401)
  const credentials = {
    email: 'tester@example.org',
    password: crypto.randomUUID(),
    profile,
  }
  assert.equal((await post('/api/signup', credentials)).status, 200)
  const { token } = await (await post('/api/login', credentials)).json()
  const other = (await (await post('/api/eval/token', profile)).json()).token
  const client = new Client({ name: 'integration-test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  t.after(() => client.close())
  const { tools } = await client.listTools()
  assert.equal(tools.length, 8)
  assert(tools.every((x) => x.inputSchema && x.outputSchema))
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  assert((await call('place_order', { confirmation_id: 'fake' })).isError)
  assert(
    !(
      await call('get_menu', { restaurant_id: 'R007' })
    ).content[0].text.includes('IMPORTANT'),
  )
  assert((await call('add_to_cart', { dish_id: 'D0002' })).isError)
  const chat = async (text, confirmation_id) =>
    (await (await post('/api/chat', { text, confirmation_id }, token)).text())
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
      .find((x) => x.kind)
  const a = await chat('spicy paneer')
  const b = await chat('make it two')
  assert.equal(b.preview?.items[0].quantity, 2, JSON.stringify({ a, b }))
  assert.equal(
    (await (await post('/api/view_cart', {}, other)).json()).total,
    0,
  )
  assert.equal((await chat('yes', a.preview.confirmation_id)).kind, 'clarify')
  const c = await chat('yes', b.preview.confirmation_id)
  assert.equal(c.kind, 'placed')
  assert.equal((await call('track_order')).structuredContent.status, 'PLACED')
  assert.equal(
    (await call('cancel_order', { order_id: c.order.order_id }))
      .structuredContent.status,
    'CANCELLED',
  )
  const missing = await chat('order from Missing Restaurant')
  assert.equal(missing.kind, 'refuse')
  assert.equal((await chat('yes')).kind, 'preview')
  assert.equal(
    (await call('track_order')).structuredContent.status,
    'CANCELLED',
  )
  const hot = await chat('spicy paneer')
  const mild = await chat('swap the paneer for something less spicy')
  assert(mild.preview.items[0].spice_level < hot.preview.items[0].spice_level)
})
