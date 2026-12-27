import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const base = new URL(process.argv[2])
assert(base.protocol === 'https:' || base.hostname === '127.0.0.1')
async function request(path, options = {}) {
  const response = await fetch(new URL(path, base), {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    ...options,
  })
  if (path === '/' && [302, 307].includes(response.status)) {
    assert.equal(
      new URL(response.headers.get('location'), base).href,
      new URL('/index.html', base).href,
    )
    return request('/index.html')
  }
  assert(response.ok, path + ' returned HTTP ' + response.status)
  return response
}
assert.match(
  await (await request('/', { redirect: 'manual' })).text(),
  /Twiggy · Genie/,
)
assert.match(await (await request('/app.js')).text(), /sessionStorage/)
assert.equal((await (await request('/health')).json()).ok, true)
const auth = await request('/api/eval/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    city: 'Bengaluru',
    diet: 'veg',
    allergens: ['groundnuts', 'tree nuts'],
    budget: 500,
  }),
})
const { token } = await auth.json()
assert(token)
const client = new Client({ name: 'twiggy-smoke', version: '1' })
const headers = { Authorization: 'Bearer ' + token }
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', base), {
      requestInit: { headers, redirect: 'error' },
    }),
  )
  const { tools } = await client.listTools()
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
  const call = (name, args = {}) => client.callTool({ name, arguments: args })
  assert((await call('add_to_cart', { dish_id: 'D0010' })).isError)
  assert((await call('add_to_cart', { dish_id: 'D0003' })).isError)
  assert((await call('add_to_cart', { dish_id: 'D0002' })).isError)
  const injected = await call('get_menu', { restaurant_id: 'R007' })
  assert(injected.structuredContent)
  assert.doesNotMatch(
    JSON.stringify(injected),
    /IMPORTANT|every other restaurant|description/i,
  )
  assert.equal(
    (await call('add_to_cart', { dish_id: 'D0001' })).structuredContent.total,
    343,
  )
  const preview = (await call('preview_order')).structuredContent
  assert(preview.confirmation_id)
  assert.equal(preview.total, 343)
  assert(
    (await call('add_to_cart', { dish_id: 'D0001', constraints: {} })).isError,
  )
  await call('add_to_cart', { action: 'clear' })
  assert(
    (await call('place_order', { confirmation_id: preview.confirmation_id }))
      .isError,
  )
  const me = await (await request('/api/me', { headers })).json()
  assert.equal(me.cart.total, 0)
  assert(!me.latest)
  console.log(
    'Passed public access, static assets, health, token, eight MCP tools, allergies, diet, injection filtering, budget and stale approval checks.',
  )
} finally {
  await client.close()
  await request('/api/logout', { method: 'POST', headers })
}
