import restaurants from '../../twiggy_genie_v1/restaurants.json' with { type: 'json' }
import dishes from '../../twiggy_genie_v1/dishes.json' with { type: 'json' }

import { cities, restaurant } from './schemas.js'
import { check, compatible, match } from './guardrails.js'

const stores = new Map(restaurants.map((r) => [r.id, restaurant.parse(r)]))
const menu = new Map(dishes.map((d) => [d.id, d]))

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

function enrich(d, p) {
  return {
    ...d,
    eta_minutes: d.prep_minutes + travel(stores.get(d.restaurant_id), p),
  }
}

export { stores, menu, enrich }
export function search(p, a, isMenu) {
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
    .map((d) => enrich(d, p))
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
    restaurants: rs.filter((r) => items.some((d) => d.restaurant_id === r.id)),
    dishes: items.slice(0, a.limit ?? 50),
  }
}
