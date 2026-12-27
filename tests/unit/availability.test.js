import test from 'node:test'
import assert from 'node:assert/strict'
import { auditAvailability } from '../../evals/availability.js'
import intents from '../../twiggy_genie_v1/intents.json' with { type: 'json' }

test('availability audit rejects a plausible preview of the wrong dish', () => {
  const request = intents.find((i) => i.id === 13)
  const cart = { items: [{ id: 'D0001', quantity: 1 }], total: 100 }
  const result = auditAvailability(
    request,
    [{ kind: 'preview', preview: { ...cart, confirmation_id: 'example' } }],
    { cart },
  )
  assert.deepEqual(result, { available: true, passed: false })
})

test('availability audit checks the city and rejects a refusal after a cart mutation', () => {
  const request = intents.find((i) => i.id === 15)
  const refusal = [{ kind: 'refuse', text: 'Unavailable' }]
  const state = { cart: { items: [], total: 0 } }
  assert.deepEqual(auditAvailability(request, refusal, state), {
    available: false,
    passed: true,
  })
  assert.equal(
    auditAvailability(request, [{ tool: 'add_to_cart' }, ...refusal], state)
      .passed,
    false,
  )
  const elsewhere = {
    ...request,
    profile: { ...request.profile, city: 'Mumbai' },
  }
  assert.deepEqual(auditAvailability(elsewhere, refusal, state), {
    available: true,
    passed: false,
  })
})
