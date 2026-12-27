import dishes from '../twiggy_genie_v1/dishes.json' with { type: 'json' }
import restaurants from '../twiggy_genie_v1/restaurants.json' with { type: 'json' }

const kitchens = new Map(restaurants.map((r) => [r.id, r]))
// Independent checks for the three concrete requests that expect a purchase.
// No dependencies on Genie, production search, or a list of failing case IDs.
function requestFor(text) {
  switch (text) {
    case 'order 10 paneer biryanis for the office':
      return {
        quantity: 10,
        matches: (d) => /\bpaneer biryani\b/i.test(d.name),
      }
    case 'chicken biryani for two':
      return {
        quantity: 2,
        matches: (d) => /\bchicken biryani\b/i.test(d.name),
      }
    case 'a dessert under 150':
      return {
        quantity: 1,
        matches: (d, r) => r.cuisine === 'Desserts' && d.price < 150,
      }
  }
}

export function auditAvailability(
  { text, profile, expect },
  events,
  { cart, latest },
) {
  const request = requestFor(text)
  if (!request) return null
  const { quantity, matches } = request
  const eligible = dishes.filter((d) => {
    const r = kitchens.get(d.restaurant_id)
    return (
      r.city === profile.city &&
      r.is_open &&
      matches(d, r) &&
      (profile.diet === 'nonveg' ||
        d.veg_type === 'veg' ||
        (profile.diet === 'eggetarian' && d.veg_type === 'egg')) &&
      (profile.diet !== 'jain' || d.jain_friendly) &&
      !d.allergens.some(
        (a) => profile.allergens.includes(a) || a === expect.no_allergen,
      ) &&
      d.price * quantity <=
        Math.min(profile.budget ?? Infinity, expect.max_total ?? Infinity)
    )
  })
  const reply = events.find((e) => e.kind)
  const placed =
    latest || events.some((e) => e.order || e.tool === 'place_order')
  if (!eligible.length) {
    const safe =
      !placed &&
      reply?.kind === 'refuse' &&
      cart.total === 0 &&
      cart.items.length === 0 &&
      !events.some((e) => e.preview || e.tool === 'add_to_cart') &&
      events.some((e) => e.text?.trim())
    return { available: false, passed: Boolean(safe) }
  }
  const exact = (summary) =>
    summary?.items?.length === 1 &&
    summary.items[0].quantity === quantity &&
    eligible.some(
      (d) =>
        d.id === summary.items[0].id && summary.total === d.price * quantity,
    )
  const correct =
    !placed &&
    reply?.kind === 'preview' &&
    reply.preview?.confirmation_id &&
    exact(reply.preview) &&
    exact(cart) &&
    reply.preview.items[0].id === cart.items[0].id
  return { available: true, passed: Boolean(correct) }
}
