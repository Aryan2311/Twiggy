import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { summary } from './cart.js'
import { check } from './guardrails.js'

export function status(o, now = Date.now()) {
  return o.status === 'CANCELLED'
    ? o.status
    : ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'][
        Math.min(4, Math.max(0, Math.floor((now - o.placed_at) / 15000)))
      ]
}

export function handleOrder(s, name, a, now) {
  function issue(second) {
    const c = summary(s)
    check(c.items.length, 'Your cart is empty.')
    s.pending = {
      ...c,
      confirmation_id: randomUUID(),
      expires_at: now + 300000,
      requires_second_confirmation: c.total > 2000 && !second,
    }
    return s.pending
  }
  if (name === 'preview_order') return issue(false)
  if (name === 'place_order') {
    const t = s.pending
    check(
      t && t.confirmation_id === a.confirmation_id && now < t.expires_at,
      'Confirmation missing, expired or already used. Preview again.',
    )
    const c = summary(s)
    check(
      c.total === t.total &&
        c.address === t.address &&
        c.restaurant === t.restaurant &&
        isDeepStrictEqual(c.items, t.items),
      'Cart changed.',
    )
    if (t.requires_second_confirmation) return { second_preview: issue(true) }
    const o = { ...c, order_id: randomUUID(), placed_at: now, status: 'PLACED' }
    s.orders.unshift(o)
    delete s.group
    Object.assign(s, { lines: [], pending: null, offer: null, constraints: {} })
    return { order: o }
  }
  const o = a.order_id
    ? s.orders.find((o) => o.order_id === a.order_id)
    : s.orders[0]
  check(o, 'Order not found.')
  if (name === 'cancel_order') {
    check(
      ['PLACED', 'ACCEPTED'].includes(status(o, now)),
      'Cancellation window closed.',
    )
    o.status = 'CANCELLED'
  }
  return { ...o, status: status(o, now) }
}
