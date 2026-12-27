import { stores, menu, enrich } from './catalogue.js'
import { check, compatible, match, mergeConstraints } from './guardrails.js'
import { quantity } from './schemas.js'

export function summary(s, lines = s.lines, f = s.constraints || {}) {
  const p = s.profile
  const items = lines.map(({ id, quantity: q }) => {
    const d = menu.get(id),
      r = stores.get(d?.restaurant_id)
    check(
      r?.city === p.city && r.is_open,
      'Restaurant closed or outside your city.',
    )
    check(
      r.id === menu.get(lines[0].id).restaurant_id,
      'Choose one restaurant per cart.',
    )
    const item = enrich(d, p)
    check(
      compatible(d, p) && match(item, f),
      'Dish conflicts with your diet, allergies or filters.',
    )
    return { ...item, quantity: quantity.parse(q) }
  })
  const total = items.reduce((t, d) => t + d.quantity * d.price, 0)
  check(
    total <= Math.min(p.budget ?? Infinity, f.max_price ?? Infinity),
    'Cart exceeds your budget.',
  )
  return {
    items,
    total,
    eta_minutes: Math.max(0, ...items.map((d) => d.eta_minutes)),
    restaurant: stores.get(items[0]?.restaurant_id)?.name || '',
    address: p.address || p.city + ' centre',
  }
}

export function updateCart(s, a) {
  check(
    !a.additional_items || !['set', 'clear'].includes(a.action),
    'Additional items require add or replace.',
  )
  const reset = ['replace', 'clear'].includes(a.action)
  const lines = reset ? [] : structuredClone(s.lines)
  const f =
    a.action === 'clear'
      ? {}
      : mergeConstraints(reset ? {} : s.constraints || {}, a.constraints ?? {})
  // Work on a copy until every line and the combined total pass summary.
  for (const item of a.action === 'clear'
    ? []
    : [a, ...(a.additional_items ?? [])]) {
    check(menu.has(item.dish_id), 'Unknown dish.')
    const i = lines.findIndex((l) => l.id === item.dish_id)
    const q = item.quantity ?? 1
    check(q || a.action === 'set', 'Invalid quantity.')
    if (i < 0 && q) lines.push({ id: item.dish_id, quantity: q })
    else if (!q) {
      check(i >= 0, 'Dish missing.')
      lines.splice(i, 1)
    } else lines[i].quantity = a.action === 'set' ? q : lines[i].quantity + q
  }
  const result = summary(s, lines, f)
  if (reset || !lines.length) delete s.group
  Object.assign(s, { lines, constraints: f, pending: null, offer: null })
  return result
}
