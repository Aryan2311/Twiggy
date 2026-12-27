import { ask, refuse, unavailable } from './replies.js'
import { ProviderUnavailable } from './planner.js'

// Rank only candidates already filtered by commerce. Cancelled orders never count.
export function favourites(orders) {
  const counts = new Map()
  for (const order of orders
    .filter((o) => o.status !== 'CANCELLED')
    .slice(0, 20)) {
    for (const { id } of order.items) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

export async function choose(
  {
    editing,
    adding,
    old,
    model,
    plan,
    q,
    f,
    list,
    counts,
    meal,
    offline,
    defaultsAllowed,
  },
  dishes,
) {
  if ((list || offline) && dishes.length) {
    const fits = (d) => Boolean(meal?.dishes.test(d.name))
    const ranked = [...dishes].sort(
      (a, b) =>
        Number(fits(b)) - Number(fits(a)) ||
        (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0),
    )
    const names = new Set()
    const selections = []
    for (const item of ranked) {
      const name = item.name.split(' (')[0]
      if (names.has(name) || item.id === old?.id) continue
      names.add(name)
      selections.push(item)
      if (selections.length === 3) break
    }
    if (!selections.length)
      return refuse('No other matches within your limits.')
    const intro =
      meal && fits(selections[0]) ? meal.label + ' picks first. ' : ''
    const lines = selections.map(
      (item, i) =>
        i +
        1 +
        '. ' +
        q +
        ' × ' +
        item.name +
        ' · ₹' +
        item.price * q +
        ' · ' +
        item.eta_minutes +
        ' min' +
        (counts.has(item.id) ? ' · Ordered before' : ''),
    )
    return {
      kind: 'options',
      choicePrompt: intro
        ? intro + 'Choose a dish to preview. Your cart is unchanged.'
        : undefined,
      choices: selections.map(
        ({
          id,
          name,
          veg_type,
          price,
          eta_minutes,
          spice_level,
          allergens,
          rating,
        }) => ({
          id,
          name,
          veg_type,
          price,
          eta_minutes,
          spice_level,
          allergens,
          rating,
          quantity: q,
          usual: counts.has(id),
        }),
      ),
      offline,
      text:
        (offline
          ? 'The AI service is busy. Here are menu matches using your filters.\n'
          : '') +
        (intro ? intro.trim() + '\n' : '') +
        lines.join('\n') +
        '\nChoose a number to preview. Your cart is unchanged.',
      offer: {
        expires: Date.now() + 300000,
        options: selections.map((d) => ({
          action: adding ? 'add' : 'replace',
          dish_id: d.id,
          quantity: q,
          constraints: f,
        })),
      },
    }
  }
  let d = dishes.find((d) => !editing || d.id !== old.id)
  if (model && d) {
    try {
      const selected = await model.select(plan.id, dishes)
      if (selected.question) {
        if (
          !defaultsAllowed ||
          !['budget', 'quantity'].includes(selected.topic)
        )
          return ask(selected.question)
      } else d = dishes.find((item) => item.id === selected.input.dish_id)
      if (!d) return unavailable()
    } catch (e) {
      if (e instanceof ProviderUnavailable)
        return choose({ offline: true, q, f, counts }, dishes)
      return unavailable()
    }
  }

  if (!d && adding)
    return refuse(
      'I couldn’t add that from the same kitchen within your limits. Your cart is unchanged.',
    )
  if (!d && editing)
    return refuse(
      'I couldn’t find a different match within those limits. Your cart is unchanged.',
    )
  if (!d) return { missing: true }
  return {
    edit: {
      dish_id: d.id,
      quantity: q,
      action: adding ? 'add' : 'replace',
      constraints: f,
    },
  }
}

export async function suggestAlternative({ search, q, f, cap }, p, call) {
  if (/\bdesserts?\b/.test(search.query)) {
    return refuse(
      'I couldn’t find a matching dessert in ' +
        p.city +
        '. Would you like to look for a snack instead?',
    )
  }
  const alternative = { ...search, query: '', limit: 100 }
  delete alternative.dish_query
  const protein = search.query.match(
    /\b(chicken|paneer|egg|mutton|prawn|fish|crab)\b/,
  )
  if (protein) alternative.dish_query = protein[1]
  const candidates = (await call('search_restaurants', alternative)).dishes
  const terms = search.query.toLowerCase().split(/\s+/).filter(Boolean)
  const score = (d) =>
    terms.filter((w) => d.name.toLowerCase().includes(w)).length
  const [option] = candidates.sort((a, b) => score(b) - score(a))
  const question = option
    ? 'Would you like ' +
      q +
      ' × ' +
      option.name +
      ' for ₹' +
      q * option.price +
      ' instead?'
    : q > 1
      ? 'Would you like fewer servings?'
      : 'Would you like another dish?'
  const out = refuse(
    'No matching open kitchen in ' +
      p.city +
      ' fits your preferences' +
      (Number.isFinite(cap) ? ' within ₹' + cap : '') +
      (q > 1 && Number.isFinite(cap)
        ? ' (₹' + Math.floor(cap / q) + ' per serving for ' + q + ')'
        : '') +
      '. ' +
      question,
  )
  if (option)
    out.offer = {
      expires: Date.now() + 300000,
      args: {
        action: 'replace',
        dish_id: option.id,
        quantity: q,
        constraints: f,
      },
    }
  return out
}
