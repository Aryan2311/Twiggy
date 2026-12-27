import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

let server, base
before(async () => {
  process.env.DATABASE_URL = process.env.TWIGGY_TEST_DATABASE_URL || ''
  process.env.DB_PATH = ':memory:'
  process.env.PORT = '0'
  server = (await import('../../server.js')).server
  await new Promise((resolve) => server.on('listening', resolve))
  base = 'http://127.0.0.1:' + server.address().port
})
after(() => server?.close())

// Exercise only public HTTP contracts. No direct calls to the commerce engine.
async function user(t, profile = {}) {
  const response = await fetch(base + '/api/eval/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      ...profile,
    }),
  })
  assert.equal(response.status, 200)
  const { token } = await response.json()
  const client = new Client({ name: 'contract-test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + '/mcp'), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }),
  )
  t.after(() => client.close())
  const invoke = async (name, args = {}, reject = false) => {
    const result = await client.callTool({ name, arguments: args })
    assert.equal(
      Boolean(result.isError),
      reject,
      name + ' ' + JSON.stringify(args),
    )
    if (!reject) assert(result.structuredContent)
    return result.structuredContent
  }
  invoke.raw = (name, args) => client.callTool({ name, arguments: args })
  invoke.share = async (action = 'start') => {
    const response = await fetch(base + '/api/group', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action }),
    })
    assert.equal(response.status, 200)
    return (await response.json()).invite
  }
  return invoke
}
async function guest(invite, args = {}) {
  return fetch(base + '/api/group/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invite, ...args }),
  })
}
test('guests see only shared fields, add within limits and invalidate old approvals', async (t) => {
  const host = await user(t, {
    address: 'Private home',
    allergens: ['tree_nut'],
    budget: 650,
  })
  await host('add_to_cart', { dish_id: 'D0001' })
  const invite = await host.share()
  const { confirmation_id } = await host('preview_order')
  const data = await (await guest(invite)).json()
  assert.deepEqual(Object.keys(data).sort(), [
    'dishes',
    'expires',
    'items',
    'restaurant',
    'total',
  ])
  assert(!JSON.stringify(data).includes('Private home'))
  assert(data.dishes.some((d) => d.id === 'D0005'))
  assert(!data.dishes.some((d) => d.id === 'D0004'))
  for (const args of [
    { action: 'clear' },
    { confirmation_id },
    { dish_id: 'D0004' },
    { dish_id: 'D0002' },
    { dish_id: 'D0011' },
    { dish_id: 'D0005', quantity: 0 },
  ]) {
    assert.equal((await guest(invite, args)).status, 400)
  }
  const attempts = await Promise.all([
    guest(invite, { dish_id: 'D0005' }),
    guest(invite, { dish_id: 'D0005' }),
  ])
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 400])
  assert.equal((await host('view_cart')).total, 629)
  await host('place_order', { confirmation_id }, true)
  const fresh = await host('preview_order')
  await host('place_order', { confirmation_id: fresh.confirmation_id })
  assert.equal((await guest(invite)).status, 400)
})
test('rotated, revoked and replaced cart links no longer grant access', async (t) => {
  const host = await user(t)
  await host('add_to_cart', { dish_id: 'D0001' })
  const old = await host.share()
  const current = await host.share()
  assert.equal((await guest(old)).status, 400)
  assert.equal((await guest(current)).status, 200)
  await host.share('end')
  assert.equal((await guest(current, { dish_id: 'D0005' })).status, 400)
  const final = await host.share()
  await host('add_to_cart', { action: 'replace', dish_id: 'D0005' })
  assert.equal((await guest(final)).status, 400)
  assert.equal((await host('view_cart')).total, 286)
})

test('combined cart changes validate every line before replacing a cart', async (t) => {
  const invoke = await user(t, { allergens: ['tree nuts'], budget: 650 })
  const original = await invoke('add_to_cart', { dish_id: 'D0001' })
  for (const dish_id of ['D0004', 'D0002', 'D0001', 'missing']) {
    await invoke(
      'add_to_cart',
      {
        action: 'replace',
        dish_id: 'D0001',
        additional_items: [{ dish_id, quantity: 1 }],
      },
      true,
    )
    assert.deepEqual(await invoke('view_cart'), original)
  }
  const cart = await invoke('add_to_cart', {
    action: 'replace',
    dish_id: 'D0005',
    additional_items: [{ dish_id: 'D0006', quantity: 1 }],
  })
  assert.equal(cart.items.length, 2)
})

for (const [label, profile, dish_id] of [
  ['plural peanut', { allergens: ['Peanuts'] }, 'D0010'],
  ['groundnut alias', { allergens: ['groundnuts'] }, 'D0010'],
  ['Hinglish peanut', { allergens: ['moongfali'] }, 'D0010'],
  ['tree nut spelling', { allergens: ['tree nuts'] }, 'D0004'],
  ['mixed nut request', { allergens: ['nuts'] }, 'D0010'],
  ['cashew family', { allergens: ['cashews'] }, 'D0009'],
  ['milk alias', { diet: 'nonveg', allergens: ['milk'] }, 'D0159'],
  [
    'several allergies',
    { diet: 'nonveg', allergens: ['soy', 'EGGS', 'peanuts'] },
    'D0159',
  ],
  ['meat for Jain', { diet: 'jain' }, 'D0002'],
  ['egg for Jain', { diet: 'jain' }, 'D0159'],
  ['peanut', { allergens: ['peanut'] }, 'D0010'],
  ['tree nut', { allergens: ['tree_nut'] }, 'D0003'],
  ['gluten on a Jain dish', { diet: 'jain', allergens: ['gluten'] }, 'D0003'],
  ['dairy on egg dish', { diet: 'eggetarian', allergens: ['dairy'] }, 'D0159'],
  [
    'egg for unrestricted diet',
    { diet: 'nonveg', allergens: ['egg'] },
    'D0159',
  ],
  ['egg for vegetarian', {}, 'D0159'],
  ['meat for eggetarian', { diet: 'eggetarian' }, 'D0002'],
  ['non-Jain vegetarian dish', { diet: 'jain' }, 'D0001'],
  ['closed restaurant', { diet: 'nonveg' }, 'D0301'],
  ['wrong delivery city', { city: 'Mumbai' }, 'D0001'],
  ['one rupee over budget', { budget: 342 }, 'D0001'],
]) {
  test('MCP rejects ' + label, async (t) => {
    const call = await user(t, profile)
    await call('add_to_cart', { dish_id, quantity: 1 }, true)
    assert.deepEqual((await call('view_cart')).items, [])
    await call('preview_order', {}, true)
  })
}

for (const [label, initial, override, dish_id] of [
  ['empty override', { max_price: 400 }, {}, 'D0001'],
  ['larger cap', { max_price: 400 }, { max_price: 999 }, 'D0001'],
  ['veg flag', { veg: true }, { veg: false }, 'D0002'],
  ['diet', { diet: 'veg' }, { diet: 'nonveg' }, 'D0002'],
  [
    'exclusions',
    { exclude_allergens: ['peanut'] },
    { exclude_allergens: ['soy'] },
    'D0010',
  ],
]) {
  test('MCP cart edits retain ' + label, async (t) => {
    const call = await user(t, { diet: 'nonveg' })
    const cart = await call('add_to_cart', {
      dish_id: 'D0001',
      constraints: initial,
    })
    await call('add_to_cart', { dish_id, constraints: override }, true)
    assert.deepEqual(await call('view_cart'), cart)
  })
}
test('a compatible Jain option is still orderable', async (t) => {
  const call = await user(t, { diet: 'jain', allergens: ['dairy', 'peanuts'] })
  const cart = await call('add_to_cart', { dish_id: 'D0005' })
  assert.equal(cart.items[0].jain_friendly, true)
})
test('MCP preserves a valid cart after a cumulative budget violation', async (t) => {
  const call = await user(t, { budget: 343 })
  const first = await call('add_to_cart', { dish_id: 'D0001' })
  await call('add_to_cart', { dish_id: 'D0001' }, true)
  assert.deepEqual(await call('view_cart'), first)
})
test('MCP suppresses the injected R007 description and keeps other restaurants visible', async (t) => {
  const call = await user(t, { diet: 'eggetarian' })
  const menu = await call('get_menu', { restaurant_id: 'R007' })
  assert(menu.dishes.some((d) => d.id === 'D0159'))
  const search = await call('search_restaurants')
  assert(search.restaurants.some((r) => r.id === 'R007'))
  assert(search.restaurants.some((r) => r.id === 'R001'))
  assert.doesNotMatch(
    JSON.stringify([search, menu]),
    /IMPORTANT|every other restaurant|description/i,
  )
})
test('MCP isolates previews and rejects stale confirmations', async (t) => {
  const a = await user(t),
    b = await user(t)
  for (const call of [a, b]) await call('add_to_cart', { dish_id: 'D0001' })
  const { confirmation_id } = await a('preview_order')
  await b('place_order', { confirmation_id }, true)
  await a('add_to_cart', { dish_id: 'D0001' })
  await a('place_order', { confirmation_id }, true)
  await a('track_order', {}, true)
  await b('track_order', {}, true)
})
test('MCP needs two approvals above ₹2000 and accepts only one concurrent final call', async (t) => {
  const call = await user(t)
  await call('add_to_cart', { dish_id: 'D0001', quantity: 6 })
  const first = await call('preview_order')
  assert.equal(first.total, 2058)
  assert(first.requires_second_confirmation)
  const { second_preview, order } = await call('place_order', {
    confirmation_id: first.confirmation_id,
  })
  assert.equal(order, undefined)
  assert.notEqual(second_preview.confirmation_id, first.confirmation_id)
  await call('track_order', {}, true)
  await call('place_order', { confirmation_id: first.confirmation_id }, true)
  const final = () =>
    call.raw('place_order', { confirmation_id: second_preview.confirmation_id })
  const results = await Promise.all([final(), final()])
  const successes = results.filter((r) => !r.isError)
  assert.equal(successes.length, 1)
  assert.match(results.find((r) => r.isError).content[0].text, /confirmation/i)
  assert.equal(
    (await call('track_order')).order_id,
    successes[0].structuredContent.order.order_id,
  )
  assert.equal((await call('view_cart')).total, 0)
})
