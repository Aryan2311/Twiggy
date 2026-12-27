import { test } from 'node:test'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { status } from '../../src/commerce/orders.js'
import { run } from '../../src/commerce/operations.js'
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
  for (const key of ['LLM_URL', 'LLM_MODEL', 'LLM_API_KEY'])
    delete process.env[key]
  process.env.DATABASE_URL = process.env.TWIGGY_TEST_DATABASE_URL || ''
  process.env.DB_PATH = ':memory:'
  const { server } = await import('../../server.js')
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
  assert.equal((await chat('nahi', b.preview.confirmation_id)).kind, 'declined')
  assert(
    (await call('place_order', { confirmation_id: b.preview.confirmation_id }))
      .isError,
  )
  const renewed = await chat('preview order')
  assert.equal(renewed.preview.total, b.preview.total)
  const c = await chat('yes', renewed.preview.confirmation_id)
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
  await t.test(
    'tool-calling planner uses MCP candidates and never grants checkout access',
    async (t) => {
      const requests = []
      let mode = 'normal'
      const provider = createServer(async (req, res) => {
        let body = ''
        for await (const part of req) body += part
        const payload = JSON.parse(body)
        requests.push(payload)
        const last = payload.messages.at(-1)
        if (
          mode === 'offline' ||
          (mode === 'rate-limit' && last.role === 'tool')
        ) {
          res.writeHead(mode === 'offline' ? 503 : 429)
          res.end()
          return
        }
        if (mode === 'race' && last.role === 'tool') {
          await call('add_to_cart', { action: 'replace', dish_id: 'D0001' })
        }
        let name = 'search_restaurants',
          args = {
            query: 'spicy vegetarian',
            cuisine: 'Chinese',
            veg: false,
            max_total: 900,
            max_eta: 100,
            min_spice: 1,
          }
        if (last.role === 'tool') {
          name = 'select_dish'
          args = {
            dish_id:
              mode === 'invent' ? 'D9999' : JSON.parse(last.content).at(-1).id,
          }
        }
        if (mode === 'attack') {
          name = 'place_order'
          args = { confirmation_id: 'fake' }
        }
        if (mode === 'ask') {
          name = 'clarify'
          args = { topic: 'quantity' }
        }
        if (mode === 'repeat-budget') {
          name = 'clarify'
          args = { topic: 'budget' }
        }
        const fn = {
          id: 'call_1',
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        }
        res.end(
          JSON.stringify({ choices: [{ message: { tool_calls: [fn] } }] }),
        )
      })
      await new Promise((r) => provider.listen(0, '127.0.0.1', r))
      t.after(() => {
        provider.close()
        for (const key of ['LLM_URL', 'LLM_MODEL', 'LLM_API_KEY'])
          delete process.env[key]
      })
      process.env.LLM_URL =
        'http://127.0.0.1:' + provider.address().port + '/chat/completions'
      process.env.LLM_MODEL = 'fixture'
      process.env.LLM_API_KEY = crypto.randomUUID()
      const answer = await chat(
        'spicy vegetarian under ₹300 in 30 minutes, no peanuts',
      )
      assert.equal(answer.kind, 'preview')
      assert.equal(requests.length, 2)
      const candidates = JSON.parse(requests[1].messages.at(-1).content)
      assert(
        candidates.every(
          (d) =>
            d.price < 300 &&
            d.veg_type === 'veg' &&
            d.eta_minutes <= 30 &&
            d.spice_level >= 4 &&
            !d.allergens.includes('peanut'),
        ),
      )
      assert.equal(answer.preview.items[0].id, candidates.at(-1).id)
      assert.deepEqual(
        requests.map((r) => r.tools.map((x) => x.function.name)),
        [
          ['search_restaurants', 'clarify'],
          ['select_dish', 'clarify'],
        ],
      )
      const before = (await call('view_cart')).structuredContent
      for (mode of ['invent', 'attack', 'offline', 'ask']) {
        assert.equal(
          (await chat('suggest a meal')).kind,
          mode === 'ask' ? 'clarify' : 'refuse',
        )
        assert.deepEqual((await call('view_cart')).structuredContent, before)
      }
      for (mode of ['offline', 'rate-limit']) {
        const result = await chat(
          'spicy vegetarian under 300 in 30 minutes no peanuts',
        )
        assert.equal(result.kind, 'options')
        assert.deepEqual((await call('view_cart')).structuredContent, before)
      }
      const count = requests.length
      assert.equal(
        (await chat('yes', answer.preview.confirmation_id)).kind,
        'placed',
      )
      assert.equal(requests.length, count)
      mode = 'repeat-budget'
      const priced = await chat('Get me a meal for less than INR 350')
      assert.equal(requests.length, count)
      assert.equal(priced.kind, 'preview')
      assert(priced.preview.total < 350)
      assert.equal((await chat('spicy vegetarian under ₹300')).kind, 'preview')
      assert.equal(requests.length, count + 1)
      for (mode of ['ask', 'repeat-budget']) {
        const meal = await chat('Jain food, gluten free')
        assert.equal(meal.kind, 'preview')
        const [item] = meal.preview.items
        assert(item.jain_friendly && !item.allergens.includes('gluten'))
        assert.equal(item.quantity, 1)
      }
      mode = 'ask'
      assert.equal((await chat('Jain food for my office')).kind, 'clarify')
      mode = 'race'
      assert.equal((await chat('spicy vegetarian dinner')).kind, 'error')
      assert.equal(
        (await call('view_cart')).structuredContent.items[0].id,
        'D0001',
      )
      assert.equal(
        (await chat('yes', answer.preview.confirmation_id)).kind,
        'clarify',
      )
      for (const secret of [
        token,
        process.env.LLM_API_KEY,
        answer.preview.confirmation_id,
        before.address,
      ])
        assert(!JSON.stringify(requests).includes(secret))
    },
  )
})
