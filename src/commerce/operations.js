import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import restaurants from '../../twiggy_genie_v1/restaurants.json' with { type: 'json' }
import dishes from '../../twiggy_genie_v1/dishes.json' with { type: 'json' }

export const cities = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
}
const str = z.string(),
  num = z.number(),
  bool = z.boolean(),
  money = num.int().positive()
const diet = z.enum(['nonveg', 'eggetarian', 'veg', 'jain'])
const allergy = z.enum([
  'peanut',
  'tree_nut',
  'gluten',
  'soy',
  'dairy',
  'shellfish',
  'egg',
])
const aliases = {
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  moongfali: 'peanut',
  tree_nuts: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnuts: 'tree_nut',
  walnut: 'tree_nut',
  milk: 'dairy',
  doodh: 'dairy',
  eggs: 'egg',
  anda: 'egg',
  soya: 'soy',
  wheat: 'gluten',
  shrimp: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  crab: 'shellfish',
}
export function canonicalAllergens(value) {
  const key = value.trim().toLowerCase().replace(/[ -]+/g, '_')
  if (key === 'nuts' || key === 'nut') return ['peanut', 'tree_nut']
  const id = Object.hasOwn(aliases, key) ? aliases[key] : key
  return allergy.safeParse(id).success ? [id] : []
}
const profileAllergens = z.array(str).transform((values, ctx) => {
  const ids = new Set()
  for (const value of values) {
    const matches = canonicalAllergens(value)
    if (!matches.length)
      ctx.addIssue({ code: 'custom', message: 'Unsupported allergen' })
    for (const id of matches) ids.add(id)
  }
  return [...ids]
})
export const profile = z
  .object({
    city: z.enum(Object.keys(cities)),
    diet,
    allergens: profileAllergens,
    budget: money.optional(),
    address: str.trim().min(1).max(180).optional(),
    lat: num.min(-90).max(90).optional(),
    lng: num.min(-180).max(180).optional(),
  })
  .strict()
  .refine((p) => (p.lat == null) === (p.lng == null))
const restaurant = z.object({
  id: str,
  name: str,
  city: str,
  cuisine: str,
  rating: num,
  is_open: bool,
  price_band: num,
  lat: num,
  lng: num,
  open_hours: str,
})
const dish = z.object({
  id: str,
  name: str,
  restaurant_id: str,
  price: num,
  rating: num,
  veg_type: str,
  spice_level: num,
  jain_friendly: bool,
  allergens: str.array(),
  prep_minutes: num,
  eta_minutes: num,
})
const line = dish.extend({ quantity: money })
const cart = z.object({
  items: line.array(),
  total: num,
  eta_minutes: num,
  restaurant: str,
  address: str,
})
const order = cart.extend({
  order_id: str,
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
  placed_at: num,
})
const preview = cart.extend({
  confirmation_id: str,
  expires_at: num,
  requires_second_confirmation: bool,
})
const filters = {
  query: str.optional(),
  cuisine: str.optional(),
  veg: bool.optional(),
  diet: diet.optional(),
  exclude_allergens: allergy.array().optional(),
  max_price: money.optional(),
  min_rating: num.min(0).max(5).optional(),
  max_eta: num.nonnegative().optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
  restaurant_id: str.optional(),
}
filters.dish_query = str.optional()
const quantity = num.int().min(1).max(99)
export const tools = {
  search_restaurants: [
    'Search open restaurants in your city and matching dishes. max_price in INR, max_eta in minutes, min_rating for restaurants.',
    { ...filters, limit: num.int().min(1).max(100).optional() },
    { restaurants: restaurant.array(), dishes: dish.array() },
  ],
  get_menu: [
    'View compatible dishes at a restaurant, including availability.',
    { ...filters, restaurant_id: str },
    { restaurant, dishes: dish.array() },
  ],
  add_to_cart: [
    'Add a dish by ID. For add or replace, additional_items are validated together with the first dish. set changes quantity (zero removes), replace starts a new cart, clear empties it. Optional constraints apply to the entire cart.',
    {
      dish_id: str.optional(),
      additional_items: z
        .array(z.object({ dish_id: str, quantity }).strict())
        .min(1)
        .max(9)
        .optional(),
      quantity: num.int().min(0).max(99).optional(),
      action: z.enum(['add', 'set', 'replace', 'clear']).optional(),
      constraints: z.object(filters).strict().optional(),
    },
    cart.shape,
  ],
  view_cart: ['Review your cart in INR.', {}, cart.shape],
  preview_order: [
    'Show this summary to the user and ask for approval. Valid five minutes.',
    {},
    preview.shape,
  ],
  place_order: [
    'Only after explicit approval. Above INR 2000 ask again and use the new confirmation_id.',
    { confirmation_id: str.min(1) },
    { order: order.optional(), second_preview: preview.optional() },
  ],
  track_order: [
    'Get order status. Defaults to latest.',
    { order_id: str.optional() },
    order.shape,
  ],
  cancel_order: [
    'Cancel before preparation begins.',
    { order_id: str },
    order.shape,
  ],
}
const stores = new Map(restaurants.map((r) => [r.id, restaurant.parse(r)]))
const menu = new Map(dishes.map((d) => [d.id, d]))
function check(ok, message) {
  if (!ok) throw Error(message)
}
function travel(r, p) {
  const [lat, lng] = p.lat == null ? cities[p.city] : [p.lat, p.lng]
  const rad = Math.PI / 180
  const a =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((lng - r.lng) * rad) / 2) ** 2
  return Math.ceil((12742 * Math.asin(Math.sqrt(Math.min(1, a))) * 60) / 25)
}
function compatible(d, p) {
  return (
    (p.diet !== 'jain' || d.jain_friendly) &&
    (p.diet === 'nonveg' ||
      !p.diet ||
      d.veg_type === 'veg' ||
      (p.diet === 'eggetarian' && d.veg_type === 'egg')) &&
    !d.allergens.some((a) => p.allergens?.includes(a))
  )
}
function mergeConstraints(previous, next) {
  const merged = { ...previous, ...next }
  for (const key of ['max_price', 'max_eta', 'max_spice']) {
    if (previous[key] != null)
      merged[key] = Math.min(previous[key], next[key] ?? Infinity)
  }
  if (previous.min_spice != null)
    merged.min_spice = Math.max(previous.min_spice, next.min_spice ?? 0)
  if (previous.veg) merged.veg = true
  const diets = ['jain', 'veg', 'eggetarian', 'nonveg']
  merged.diet = diets.find((d) => d === previous.diet || d === next.diet)
  merged.exclude_allergens = [
    ...new Set([
      ...(previous.exclude_allergens ?? []),
      ...(next.exclude_allergens ?? []),
    ]),
  ]
  return merged
}
function match(d, f) {
  return (
    compatible(d, { diet: f.diet, allergens: f.exclude_allergens }) &&
    (!f.veg || d.veg_type === 'veg') &&
    d.price <= (f.max_price ?? Infinity) &&
    d.eta_minutes <= (f.max_eta ?? Infinity) &&
    d.spice_level >= (f.min_spice ?? 0) &&
    d.spice_level <= (f.max_spice ?? 5)
  )
}
export function status(o, now = Date.now()) {
  return o.status === 'CANCELLED'
    ? o.status
    : ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'][
        Math.min(4, Math.max(0, Math.floor((now - o.placed_at) / 15000)))
      ]
}
export function run(s, name, input, now = Date.now()) {
  const a = z.object(tools[name][1]).strict().parse(input)
  const p = s.profile
  function enrich(d) {
    return {
      ...d,
      eta_minutes: d.prep_minutes + travel(stores.get(d.restaurant_id), p),
    }
  }
  if (name === 'search_restaurants' || name === 'get_menu') {
    const isMenu = name === 'get_menu'
    const rs = [...stores.values()].filter(
      (r) =>
        r.city === p.city &&
        (isMenu || r.is_open) &&
        (!a.restaurant_id || a.restaurant_id === r.id) &&
        r.rating >= (a.min_rating ?? 0) &&
        r.cuisine.toLowerCase().includes(a.cuisine?.toLowerCase() || ''),
    )
    if (isMenu) check(rs.length, 'Restaurant unavailable in your city.')
    const ids = new Set(rs.map((r) => r.id))
    const words = (a.query || '').toLowerCase().split(/\s+/)
    const items = dishes
      .filter(
        (d) =>
          ids.has(d.restaurant_id) &&
          compatible(d, p) &&
          d.price <= (p.budget ?? Infinity),
      )
      .map(enrich)
      .filter((d) => {
        const r = stores.get(d.restaurant_id)
        const labels = [r.name, r.cuisine, d.name].map((v) => v.toLowerCase())
        return (
          match(d, a) &&
          labels.some((label) => words.every((w) => label.includes(w))) &&
          (!a.dish_query ||
            d.name.toLowerCase().includes(a.dish_query.toLowerCase()))
        )
      })
      .sort(
        (x, y) =>
          y.rating - x.rating ||
          x.eta_minutes - y.eta_minutes ||
          x.price - y.price,
      )
    if (isMenu) return { restaurant: rs[0], dishes: items }
    return {
      restaurants: rs.filter((r) =>
        items.some((d) => d.restaurant_id === r.id),
      ),
      dishes: items.slice(0, a.limit ?? 50),
    }
  }
  function summary(lines = s.lines, f = s.constraints || {}) {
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
      check(
        compatible(d, p) && match(enrich(d), f),
        'Dish conflicts with your diet, allergies or filters.',
      )
      return { ...enrich(d), quantity: quantity.parse(q) }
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
  if (name === 'view_cart') return summary()
  if (name === 'add_to_cart') {
    check(
      !a.additional_items || !['set', 'clear'].includes(a.action),
      'Additional items require add or replace.',
    )
    const reset = ['replace', 'clear'].includes(a.action)
    const lines = reset ? [] : structuredClone(s.lines)
    const f =
      a.action === 'clear'
        ? {}
        : mergeConstraints(
            reset ? {} : s.constraints || {},
            a.constraints ?? {},
          )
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
    const result = summary(lines, f)
    if (reset || !lines.length) delete s.group
    Object.assign(s, { lines, constraints: f, pending: null, offer: null })
    return result
  }
  function issue(second) {
    const c = summary()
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
    const c = summary()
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
