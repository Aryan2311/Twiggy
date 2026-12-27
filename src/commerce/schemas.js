import { z } from 'zod'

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
export const restaurant = z.object({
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
export const quantity = num.int().min(1).max(99)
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
