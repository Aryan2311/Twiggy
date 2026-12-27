import test from 'node:test'
import assert from 'node:assert/strict'
import { respond } from './genie.js'
import { run } from './commerce.js'

for (const key of ['LLM_MODEL', 'LLM_API_KEY', 'LLM_URL'])
  delete process.env[key]

function session() {
  const state = {
    profile: { city: 'Bengaluru', diet: 'veg', allergens: [] },
    lines: [],
    orders: [],
  }
  const call = async (name, args = {}) => run(state, name, args)
  const say = (text, id) => respond(text, structuredClone(state), call, id)
  return { say, state, call }
}
test('follow-ups preserve allergy, price and ETA and invalidate stale approval', async () => {
  const { say, state } = session()
  const first = (
    await say('spicy vegetarian under ₹300 in 30 minutes no peanuts')
  ).preview
  assert.equal((await say('something cheaper')).kind, 'refuse')
  assert.equal(state.lines[0].id, first.items[0].id)
  const next = (await say('something else')).preview
  assert(next.total < 300)
  assert(next.eta_minutes <= 30)
  assert(
    next.items.every(
      (d) => !d.allergens.includes('peanut') && d.spice_level >= 4,
    ),
  )
  assert.equal((await say('yes', first.confirmation_id)).kind, 'clarify')
  assert.equal(state.orders.length, 0)
})
test('cheaper compares against the previous order total', async () => {
  const { say, call } = session()
  await call('add_to_cart', { dish_id: 'D0001' })
  assert((await say('something cheaper')).preview.total < 343)
})
test('same kitchen additions, targeted removal and serving edits', async () => {
  const { say, call } = session()
  await call('add_to_cart', { dish_id: 'D0001' })
  const pair = (await say('add upma')).preview
  assert.equal(pair.items.length, 2)
  assert.equal((await say('remove')).kind, 'clarify')
  assert.equal((await say('remove the upma')).preview.items.length, 1)
  assert.equal((await say('one more')).preview.items[0].quantity, 2)
  assert.equal((await say('remove one')).preview.items[0].quantity, 1)
  assert.equal((await say('remove it')).kind, 'cleared')
})
