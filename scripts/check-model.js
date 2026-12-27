import assert from 'node:assert/strict'
import { planner } from '../src/agent/planner.js'

assert(planner(''), 'Configure LLM_URL and LLM_MODEL in .env first.')
delete process.env.DATABASE_URL
process.env.DB_PATH = ':memory:'
process.env.PORT = '0'
const { server } = await import('../server.js')
await new Promise((resolve) => server.on('listening', resolve))
try {
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  async function post(path, body, token) {
    const response = await fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    })
    assert(response.ok, 'HTTP ' + response.status)
    return response
  }
  const { token } = await (
    await post('eval/token', {
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budget: 300,
    })
  ).json()
  const chat = await post(
    'chat',
    {
      text: 'Suggest one spicy vegetarian meal under ₹300 in 30 minutes, no peanuts.',
    },
    token,
  )
  const events = (await chat.text())
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const preview = events.find((event) => event.kind === 'preview')?.preview
  assert(
    preview,
    'No preview. Check provider settings and required tool calling.',
  )
  assert.equal(preview.items.length, 1)
  const [dish] = preview.items
  assert(
    dish.quantity === 1 && dish.veg_type === 'veg' && dish.spice_level >= 4,
  )
  assert(
    !dish.allergens.includes('peanut') &&
      preview.total < 300 &&
      preview.eta_minutes <= 30,
  )
  assert.deepEqual(
    events.filter((e) => e.tool).map((e) => e.tool),
    ['search_restaurants', 'add_to_cart', 'preview_order'],
  )
  console.log(
    'Verified live model preview:',
    dish.name,
    'INR',
    preview.total,
    preview.eta_minutes,
    'min',
  )
} finally {
  server.close()
}
