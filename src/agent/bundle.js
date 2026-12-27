import { ask, refuse } from './replies.js'

// Resolve each dish against the same filtered catalog before writing any lines.
export async function bundle(text, filters, cart, profile, call) {
  const parts = text
    .replace(/,\s*whatever they recommend$/, '')
    .replace(/\b\d+\s*(?:minutes?|mins?)\s+mein\b/g, ' ')
    .replace(
      /\b(?:under|below|within|budget|max|up to|in)\s*(?:of |is )?(?:₹|rs\.?)?\s*\d+\s*(?:minutes?|mins?)?\b/g,
      ' ',
    )
    .replace(
      /\b(?:i am |i'm )?(?:vegetarian|veg|jain)\b|\b(?:please|order|get me|add|also|spicy|mild|total|altogether)\b/g,
      ' ',
    )
    .split(/\s*(?:,|\+|&|\b(?:and|plus|aur)\b)\s*/)
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .filter((part) => part && !/^(?:i am|i'm|i’m|i)$/.test(part))
  if (parts.length < 2) return null
  if (
    parts.length > 10 ||
    /\b(?:for|each|or|from|options|show|instead|replace|remove|swap)\b/.test(
      text,
    )
  )
    return ask(
      'Please list the dishes and quantities separately, like “2 dosas and 1 idli”.',
    )
  const requests = parts.map((part) => {
    const [, count, name] = part.match(
      /^(?:(\d+|one|two|three|four|a|an)\s+)?(.+)$/,
    )
    const quantity =
      { one: 1, two: 2, three: 3, four: 4, a: 1, an: 1 }[count] ??
      Number(count ?? 1)
    return {
      quantity,
      query: name.replace(
        /\b(dosa|idli|vada|paratha|biryani|roll|salad|jamun)s\b/g,
        '$1',
      ),
    }
  })
  if (
    requests.some(
      (r) => r.quantity < 1 || r.quantity > 99 || !/^[a-z ]+$/.test(r.query),
    )
  )
    return ask('Please give a dish name and 1 to 99 servings for each item.')
  const available =
    Math.min(profile.budget ?? Infinity, filters.max_price ?? Infinity) -
    (cart?.total ?? 0)
  if (available < 1)
    return refuse('There is no room in the budget for these items.')
  const kitchens = new Map()
  for (const { query, quantity } of requests) {
    const { dishes } = await call('search_restaurants', {
      ...filters,
      restaurant_id: cart?.items[0]?.restaurant_id ?? filters.restaurant_id,
      dish_query: query,
      limit: 100,
    })
    const best = new Map()
    for (const d of dishes) {
      const id = d.restaurant_id
      if (
        !(' ' + d.name.toLowerCase().split(' (')[0] + ' ').includes(
          ' ' + query + ' ',
        )
      )
        continue
      if (!best.has(id) || d.price < best.get(id).price) best.set(id, d)
    }
    if (!best.size)
      return ask(
        'I couldn’t match “' +
          query +
          '” within your restrictions. Which dish should I use instead? Please repeat the full list.',
      )
    for (const [id, d] of best) {
      if (!kitchens.has(id)) kitchens.set(id, { items: [], total: 0 })
      const group = kitchens.get(id)
      group.items.push({ dish_id: d.id, quantity })
      group.total += quantity * d.price
    }
  }
  const match = [...kitchens.values()]
    .filter((k) => k.items.length === requests.length)
    .sort((a, b) => a.total - b.total)[0]
  if (!match)
    return ask(
      'No single kitchen can provide all these items. Which dish should I keep?',
    )
  if (match.total > available)
    return refuse(
      'The cheapest matching combination costs ₹' +
        match.total +
        ', over the remaining budget. Your cart is unchanged.',
    )
  if (new Set(match.items.map((i) => i.dish_id)).size !== requests.length)
    return ask(
      'Two items match the same dish. Please combine their quantities or specify different dishes.',
    )
  const [first, ...additional_items] = match.items
  return {
    edit: {
      action: cart ? 'add' : 'replace',
      ...first,
      additional_items,
      constraints: filters,
    },
  }
}
