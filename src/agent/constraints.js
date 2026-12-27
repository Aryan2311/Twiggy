import { canonicalAllergens } from '../commerce/schemas.js'
import { ask, refuse } from './replies.js'

export async function parseConstraints(
  t,
  s,
  call,
  { editing, adding, refining },
) {
  const p = s.profile
  const f = editing || adding ? { ...s.constraints } : {}
  const cart = editing || adding ? await call('view_cart') : null
  const current = cart?.items[0]
  if (!refining || adding || /something else|another option/.test(t))
    delete f.dish_query
  if (editing && /cheaper/.test(t)) {
    const ceiling = cart.total - 1
    if (ceiling < 1) return refuse('There is no lower price available.')
    f.max_price = Math.min(f.max_price ?? Infinity, ceiling)
  }
  if (editing && /faster/.test(t)) f.max_eta = cart.eta_minutes - 1
  const budgets = [
    ...t.matchAll(
      /\b(under|below|within|budget|max|up to)\s*(?:of |is )?(?:₹|rs\.?)?\s*(\d+)\b(?!\s*(?:min|hour))/g,
    ),
  ]
  const budget = budgets.length > 0
  for (const [, operator, amount] of budgets) {
    const ceiling =
      Number(amount) - Number(['under', 'below'].includes(operator))
    f.max_price = Math.min(f.max_price ?? Infinity, ceiling)
  }
  const eta = t.match(/(?:(under|below)\s+)?(\d+)\s*min/)
  if (eta)
    f.max_eta = Math.min(
      f.max_eta ?? Infinity,
      Math.max(0, Number(eta[2]) - Number(!!eta[1])),
    )
  if (/\b(jain)\b/.test(t)) f.diet = 'jain'
  else if (/\b(?:eggetarian|eggitarian)\b/.test(t)) f.diet = 'eggetarian'
  else if (/\b(veg|vegetarian|shakahari)\b/.test(t) && !/\bnon[- ]?veg/.test(t))
    f.veg = true
  if (/less spicy|milder/.test(t)) {
    f.max_spice = current.spice_level - 1
    delete f.min_spice
  } else if (editing && /more spicy|spicier/.test(t)) {
    f.min_spice = current.spice_level + 1
    delete f.max_spice
  } else if (/mild|not spicy|kam teekha/.test(t)) f.max_spice = 2
  else if (/spicy|teekha|tikha/.test(t)) f.min_spice = 4
  if (
    /vegan|lactose|sesame|mustard|garlic|onion|fish allergy|kiwi|celery|lupin|sulphites?|sulfites?/.test(
      t,
    )
  )
    return refuse(
      'I can’t verify that restriction from this menu. No order placed.',
    )
  const exclusions = new Set([...(f.exclude_allergens || []), ...p.allergens])
  let queryText = t.replace(/biryanis/g, 'biryani')
  const ingredient = String.raw`(?:tree[ _-]nuts?|peanuts?|groundnuts?|nuts?|cashews?|walnuts?|almonds?|soya?|dairy|milk|eggs?|shellfish|prawns?|shrimp|crab|gluten|wheat)\b`
  const group =
    ingredient +
    '(?:(?: *, *(?:(?:and|or) +)?| +(?:and|or|aur) +| *[/&+] *)' +
    ingredient +
    ')*'
  const restrictions = new RegExp(
    '\\b(?:no |without |avoid |allergic to |exclude |free of |cannot eat |can.t eat |allerg(?:y|ies):? +)(' +
      group +
      ')|\\b(' +
      group +
      ')[ -](?:free|allergy|allergies)\\b',
    'g',
  )
  let unknownRestriction = false
  queryText = queryText.replace(
    restrictions,
    (whole, prefix, suffix, offset, source) => {
      const tail = source.slice(offset + whole.length)
      // A trailing restriction may have matched only the last known ingredient.
      if (
        suffix &&
        /(?:\b(?:aur|and|or)|[&+/])\s*$/.test(source.slice(0, offset))
      )
        unknownRestriction = true
      if (
        prefix &&
        /^\s*(?:[&+/]|\b(?:and|or|aur)\b|,)\s*(?!$)/.test(tail) &&
        !/^\s*(?:[&+/]|\b(?:and|or|aur)\b|,)\s*(?:i\b|i'm|no\b|without\b|avoid\b|under\b|within\b|in \d|vegetarian\b|veg\b|jain\b|spicy\b|mild\b|please\b)/.test(
          tail,
        )
      )
        unknownRestriction = true
      for (const item of (prefix || suffix).match(
        new RegExp(ingredient, 'g'),
      )) {
        for (const id of canonicalAllergens(item)) exclusions.add(id)
      }
      return ' '
    },
  )
  if (
    unknownRestriction ||
    /allerg|without|\bno |avoid|\bnahi\b|mat dalna|\bexclude\b|[ -]free\b|cannot eat|can.t eat/.test(
      queryText,
    )
  )
    return refuse(
      'I couldn’t verify all exclusions. Please specify the allergen separately.',
    )
  f.exclude_allergens = [...exclusions]
  if (
    (exclusions.has('egg') && /\begg\b/.test(queryText)) ||
    (exclusions.has('shellfish') && /prawn|crab|shrimp/.test(queryText))
  )
    return refuse(
      'That dish conflicts with your allergy. Would you like a different dish?',
    )
  if (editing && /swap|replace/.test(t))
    queryText = queryText.split(/\b(?:for|with)\b/).at(-1)
  if (/\bor\b/.test(queryText))
    return ask(
      'Which dish would you prefer? Please specify one choice or ask for options.',
    )

  return { queryText, f, cart, budget, eta }
}
