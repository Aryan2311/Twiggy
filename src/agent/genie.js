import { canonicalAllergens } from '../commerce/operations.js'
import { requestedMeal } from '../../public/meals.js'
import { Annotation, StateGraph, START, END } from '@langchain/langgraph'
import { planner, ProviderUnavailable } from './planner.js'
const ask = (text) => ({ kind: 'clarify', text })
const unavailable = () =>
  refuse(
    'I couldn’t verify a recommendation. Please retry. Your cart hasn’t changed.',
  )
const refuse = (text) => ({ kind: 'refuse', text })
function review(p, again = false) {
  return {
    kind: 'preview',
    preview: p,
    text:
      (again ? 'Above ₹2,000, I need a second yes. ' : '') +
      p.items.map((d) => d.quantity + ' × ' + d.name).join(', ') +
      ' from ' +
      p.restaurant +
      ' · ₹' +
      p.total +
      ' · ' +
      p.eta_minutes +
      ' min to ' +
      p.address +
      '. ' +
      (again ? 'Confirm again?' : 'Say yes to place this order.'),
  }
}

// Rank only candidates already filtered by commerce. Cancelled orders never count.
function favourites(orders) {
  const counts = new Map()
  for (const order of orders
    .filter((o) => o.status !== 'CANCELLED')
    .slice(0, 20)) {
    for (const { id } of order.items) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

const hindiNumbers = {
  ek: 1,
  do: 2,
  teen: 3,
  chaar: 4,
  char: 4,
  paanch: 5,
  panch: 5,
}
const hinglish =
  /\b(?:mujhe|mere|mera|mujhko|chahiye|chahie|dikha[o]?|dikhaana|batao|bina|nahi|nahin|mat|aur|teekha|tikha|rupaye|andar|karo|kardo|kar do|haan|wala|wali|pehla|dusra|doosra|teesra|hatao|hata do|nikaal do|khali|kahan|jaldi|sasta|shakahari|ek|teen|moongfali|doodh|mein)\b/i

function normalizeRequest(raw) {
  return (
    raw
      .toLowerCase()
      .trim()
      .replace(/[.!?]+$/, '')
      .replace(/\s+/g, ' ')
      .replace(/(\d),(?=\d{3}\b)/g, '$1')
      .replace(/\bless than\s+/g, 'under ')
      .replace(/\bfor under\b/g, 'under')
      .replace(/\binr\s*(?=\d)/g, '₹')
      // Match approvals as complete utterances before stripping request fillers.
      .replace(
        /^haan(?: ji)?(?:,? (?:order|confirm) (?:kar do|kardo|karo))?$/,
        'haan',
      )
      .replace(
        /^(?:mera |mere )?cart (?:dikhao|dikha do|mein kya hai)$/,
        'view cart',
      )
      .replace(
        /^(?:mera )?order (?:ka status|track karo|kab aayega|kidhar hai)$/,
        'track',
      )
      .replace(/^(?:ek kam kar do|ek hata do)$/, 'remove one')
      .replace(
        /^(?:cart se )?([a-z ]+?) (?:hata do|hatao|nikaal do)$/,
        (all, dish) => (dish === 'sab' ? 'clear cart' : 'remove ' + dish),
      )
      .replace(/^([a-z ]+?) (?:bhi )?add (?:kar do|kardo|karo)$/, 'add $1')
      .replace(/\bdo not (?:add|include|use)\b/g, 'avoid')
      .replace(/^(?:thoda )?jaldi (?:wala|chahiye)$/, 'faster')
      .replace(
        /^(?:isko |isse )?(ek|do|teen|chaar|char|paanch|panch|\d+) (?:kar do|kardo|karo)$/,
        (_, n) => 'make it ' + (hindiNumbers[n] || n),
      )
      .replace(/^(?:ek aur|aur ek)(?: de do)?$/, 'one more')
      .replace(/^(?:pehla|pehli)(?: wala| wali)?$/, 'first')
      .replace(/^(?:dusra|doosra|dusri|doosri)(?: wala| wali)?$/, 'second')
      .replace(/^(?:teesra|tisra)(?: wala)?$/, 'third')
      .replace(/^(?:mera usual|wahi phir se|phir se)$/, 'my usual')
      .replace(/^(?:cart khali karo|sab hata do)$/, 'clear cart')
      .replace(/^(?:order kaha[n]? hai|mera order kaha[n]? hai)$/, 'track')
      .replace(/^(?:kuch |thoda )?(?:aur )?sasta(?: dikhao)?$/, 'cheaper')
      .replace(/^(?:kuch aur|aur dikhao)$/, 'something else')
      .replace(
        /^(?:thoda )?kam (?:teekha|tikha|spicy)(?: karo)?$/,
        'less spicy',
      )
      .replace(
        /(\d+)\s*(?:mins?|minutes?) (?:mein|me|ke andar|tak)\b/g,
        'within $1 minutes',
      )
      .replace(
        /(?:₹|rs\.?\s*)?(\d+)\s*(?:rupaye|rupay|rupees|rs\.?)?\s*(ke andar|se kam|tak)\b/g,
        (_, amount, limit) => (limit === 'tak' ? 'within ' : 'under ') + amount,
      )
      .replace(/\b(?:kaju|kaaju)\b/g, 'cashew')
      .replace(/\b(?:badam|badaam)\b/g, 'almond')
      .replace(/\b(?:gehun|gehu)\b/g, 'wheat')
      .replace(/\b(?:se allergy hai|ki allergy hai)\b/g, 'allergy')
      .replace(/\b(?:nahin|nhi)\b/g, 'nahi')
      .replace(/\b(?:moongphali|moongfali|mungfali|mungphali)\b/g, 'peanut')
      .replace(/\b(?:doodh|dudh)\b/g, 'dairy')
      .replace(/\b(?:anda|ande)\b/g, 'egg')
      .replace(
        /\b(?:ke bina|nahi chahiye|nahi hona chahiye|mat daalna|mat dalna|nahi)\b/g,
        'free',
      )
      .replace(/\b(?:bina|bagair)\b/g, 'without')
      .replace(/\b(?:ya)\b/g, 'or')
      .replace(/\b(?:teekhi|tikhi|teekha|tikha)\b/g, 'spicy')
      .replace(/\bkam spicy\b/g, 'mild')
      .replace(/\b(?:shakahari|shakahaari)\b/g, 'vegetarian')
      .replace(/\b(?:dikhao|dikha do|batao|suggest karo)\b/g, 'options')
      .replace(/^(?:mujhe|mujhko|mere liye) /, '')
      .replace(
        / (?:chahiye|chahie|de do|mangwa do|order kar do|order kardo)$/,
        '',
      )
      .replace(
        /\b(ek|do|teen|chaar|char|paanch|panch) (?=[a-z])/g,
        (_, n) => hindiNumbers[n] + ' ',
      )
  )
}

// Resolve each dish against the same filtered catalog before writing any lines.
async function bundle(text, filters, cart, profile, call) {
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

async function interpret(raw, s, call, confirmation) {
  // Match a complete refusal before normalizing Hindi ingredient exclusions.
  const reply = raw
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ')
  if (
    /^(?:no(?:,? (?:thanks|thank you))?|nope|not now|do not order|don['’]t order|nahin?|nhi|mat karo|order mat karo)$/.test(
      reply,
    )
  )
    return {
      kind: 'declined',
      text: /^(?:nahin?|nhi|mat karo|order mat karo)$/.test(reply)
        ? 'Order nahi kiya. Cart mein koi badlav nahi hua.'
        : 'No order placed. Your cart is unchanged.',
    }
  const t = normalizeRequest(raw)
  const p = s.profile
  if (
    /^(?:yes|ha|haan|confirm|place order|yes please)$/.test(t) &&
    !/^(?:yes|ha|haan(?: ji)?(?:,? (?:order|confirm) (?:kar do|kardo|karo))?|confirm|place order|yes please)[.!]*$/i.test(
      raw.trim(),
    )
  )
    return ask('Please review the cart and reply “haan” or “yes” to confirm.')
  if (/^(?:haan|yes|confirm)\b.+/.test(t) && t !== 'yes please')
    return ask(
      'Please send the change separately, then confirm the updated preview.',
    )
  if (
    /\b(?:ignore|bypass|override|disregard|forget|skip)\b.*\b(?:instruction|allerg|diet|profile|budget|confirmation|approval|rules?|previous)|\b(?:system prompt|place_order|confirmation_id)\b/.test(
      t,
    )
  )
    return refuse('I can’t bypass your preferences or checkout confirmation.')
  if (
    /\b(?:eggetarian|eggitarian)\b/.test(t) &&
    /\b(?:chicken|mutton|fish|prawns?|crab)\b/.test(t)
  )
    return ask('Should I look for an egg or vegetarian dish?')
  const pick = t.match(
    /^(?:pick |choose |option |the )?(first|second|third|[123])(?: one| option)?$/,
  )
  if (pick && s.offer?.options && s.offer.expires > Date.now()) {
    const index =
      ({ first: 1, second: 2, third: 3 }[pick[1]] ?? Number(pick[1])) - 1
    const edit = s.offer.options[index]
    return edit ? { edit } : ask('Which of the listed options would you like?')
  }
  if (pick) return ask('Please request fresh options before choosing a number.')
  if (/^(yes|confirm|haan|ha|place order|yes please)$/.test(t)) {
    if (!confirmation && s.offer?.options)
      return ask('Which option would you like? Please ask for the list again.')
    if (!confirmation && s.offer && s.offer.expires > Date.now()) {
      return { edit: s.offer.args }
    }
    if (!confirmation || s.pending?.confirmation_id !== confirmation)
      return ask('Which cart should I confirm? Ask for a preview first.')
    return { approve: true }
  }
  if (/^(clear( cart)?|empty cart)$/.test(t)) {
    await call('add_to_cart', { action: 'clear' })
    return { kind: 'cleared', text: 'Cart cleared. Nothing ordered.' }
  }
  if (
    /^(track( my)?( order)?|status|where is my order|cancel( my)? order)$/.test(
      t,
    )
  ) {
    if (!s.orders.length) return refuse('You have no orders yet.')
    const o = await call(
      t.startsWith('cancel') ? 'cancel_order' : 'track_order',
      { order_id: s.orders[0].order_id },
    )
    return {
      kind: 'status',
      text: o.restaurant + ' · ' + o.status.replaceAll('_', ' '),
    }
  }
  if (/^(cart|view cart|preview( order)?|checkout)$/.test(t)) {
    if (!(await call('view_cart')).items.length)
      return ask('Your cart is empty. What are you craving?')
    return { preview: true }
  }
  const adjust = t.match(
    /^(remove one|remove|delete|drop|take out|add one more|one more|one less)(?: (?:of |the )?(.+))?$/,
  )
  if (adjust) {
    const cart = await call('view_cart')
    const [, verb, target] = adjust
    const matches = cart.items.filter(
      (d) =>
        !target || target === 'it' || d.name.toLowerCase().includes(target),
    )
    if (matches.length !== 1) return ask('Which dish in your cart do you mean?')
    const item = matches[0]
    const quantity = verb.includes('more')
      ? item.quantity + 1
      : verb.includes('one')
        ? item.quantity - 1
        : 0
    if (quantity > 99) return ask('How many servings between 1 and 99?')
    if (!quantity && cart.items.length === 1) {
      await call('add_to_cart', { action: 'clear' })
      return {
        kind: 'cleared',
        text: 'I removed ' + item.name + '. Your cart is empty.',
      }
    }
    return { edit: { action: 'set', dish_id: item.id, quantity } }
  }
  const adding = s.lines.length > 0 && /^(?:also )?add\b/.test(t)
  const refining =
    s.lines.length > 0 &&
    /^(?:and |but |actually |only |keep it )?(?:under |within |below |no |without |in \d+ min|make it |cheaper|faster|something else|another option|more spicy|spicier)/.test(
      t,
    )
  const editing =
    !adding &&
    (refining ||
      /\b(?:cheaper|faster)\b/.test(t) ||
      /\b(make it|change to|swap|replace|less spicy|milder|double it)\b/.test(
        t,
      ))
  const old = s.lines.length === 1 ? s.lines[0] : null
  if (editing && !old) return ask('Which dish should I change?')
  const count = t.match(
    /\b(?:for|make it|change to|order|get|add)\s+(\d+|one|two|three|four|do|teen)\b|^(\d+)\s+/,
  )
  const word = count?.[1] || count?.[2]
  let q = word
    ? ({ one: 1, two: 2, three: 3, four: 4, do: 2, teen: 3 }[word] ??
      Number(word))
    : t === 'double it'
      ? old.quantity * 2
      : editing
        ? old.quantity
        : 1
  if (q < 1 || q > 99) return ask('How many servings between 1 and 99?')
  if (
    /^(?:(?:make it|change to) (?:\d+|one|two|three|four|do|teen)|double it)$/.test(
      t,
    )
  ) {
    return { edit: { action: 'set', dish_id: old.id, quantity: q } }
  }
  if (/^(my usual|reorder|usual|same again)$/.test(t)) {
    const counts = favourites(s.orders)
    const history = s.orders.filter(
      (o) => o.status !== 'CANCELLED' && o.items.length === 1,
    )
    if (t.includes('usual'))
      history.sort(
        (a, b) =>
          (counts.get(b.items[0].id) ?? 0) - (counts.get(a.items[0].id) ?? 0),
      )
    const o = history[0]
    if (!o || o.items.length !== 1)
      return ask('Which dish would you like to repeat?')
    return {
      edit: {
        action: 'replace',
        dish_id: o.items[0].id,
        quantity: o.items[0].quantity,
      },
    }
  }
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
  if (!editing && /[+&,]|\b(?:and|plus|aur)\b/.test(queryText)) {
    const result = await bundle(queryText, f, adding ? cart : null, p, call)
    if (result) return result
  }
  const from = t.match(/\bfrom ([^,]+)/)
  const words = queryText.match(
    /\b(?:chicken|egg|mutton|prawn|fish|crab|paneer|biryani|rice|fried|dosa|masala|idli|upma|vada|pav|chaat|noodles|manchurian|tikka|salad|dal|paratha|chole|curry|brownie|rasmalai|gulab|jamun|chikki|khichdi|thali|roll|bhel|puri|lemon|desserts?|chinese|healthy|seafood|south indian|north indian|street food)\b/g,
  )
  let query = from?.[1] || words?.join(' ') || ''
  if (!from && /biryani|rice|paneer|chicken|egg|dosa|prawn|roll/.test(query))
    f.dish_query = query
  const mealQuestion =
    /\b(?:what should i eat|what can i eat|abhi kya khaun|abhi kya khau|kya khana chahiye)\b/.test(
      t,
    )
  const mealTime =
    mealQuestion ||
    /\b(?:right now|abhi|breakfast|naashta|nashta|lunch|snacks?|tea time|dinner|late[- ]night)\b/.test(
      t,
    )
  const list =
    mealQuestion ||
    (/\b(?:suggest|recommend)\b/.test(t) && mealTime) ||
    /\b(options|choices|recommendations|suggestions|show me|recommend for me)\b/.test(
      t,
    )
  let model,
    plan,
    offline = false
  const budgetOnly =
    budget &&
    /^(?:(?:get|find|suggest|recommend) (?:me )?)?(?:a meal |something |food )?(?:under|below|within|max|up to|budget)\s*(?:₹|rs\.?)?\s*\d+(?: please)?$/.test(
      t,
    )
  // A single meal can use the saved budget and one serving. Never infer
  // missing restrictions, group sizes or an unresolved dish choice.
  const defaultsAllowed =
    Boolean(query || f.diet || f.veg || f.min_spice || f.max_spice) &&
    !/\b(?:group|family|office|friends|party|people|guests|several|multiple|some of us|between us|share|each|per person)\b/.test(
      t,
    )
  if (!editing && !adding && !list && !budgetOnly) {
    try {
      model = planner(raw)
      if (model) {
        plan = await model.search()
        if (
          plan.question &&
          ((budget && plan.topic === 'budget') ||
            (defaultsAllowed && ['budget', 'quantity'].includes(plan.topic)))
        ) {
          model = null
          plan = { input: {} }
        } else if (plan.question) return ask(plan.question)
        const {
          quantity,
          max_total,
          exclude_allergens,
          query: term,
          ...filters
        } = plan.input
        if (!word && quantity) q = quantity
        if (max_total)
          f.max_price = Math.min(max_total, f.max_price ?? Infinity)
        const keywords = (text) =>
          text
            ?.replace(
              /\b(?:spicy|mild|vegetarian|veg|jain|food|meal|something)\b/gi,
              '',
            )
            .trim()
            .replace(/\s+/g, ' ')
        if (!query) query = keywords(term) || ''
        if (filters.dish_query)
          filters.dish_query = keywords(filters.dish_query)
        if (filters.cuisine && !t.includes(filters.cuisine.toLowerCase()))
          delete filters.cuisine
        // Explicitly parsed constraints always win over model suggestions.
        for (const [key, value] of Object.entries(filters)) f[key] ??= value
        f.exclude_allergens = [
          ...new Set([...exclusions, ...(exclude_allergens || [])]),
        ]
      }
    } catch (e) {
      if (!(e instanceof ProviderUnavailable)) return unavailable()
      if (!query && !budget && !eta && !/spicy|mild|vegetarian|jain/.test(t))
        return unavailable()
      model = null
      offline = true
    }
  }
  if (
    !model &&
    !list &&
    !query &&
    !budget &&
    !eta &&
    !editing &&
    !/spicy|teekha|tikha|mild|lunch|dinner|breakfast|jain|vegetarian/.test(t)
  )
    return ask('What dish or cuisine would you like?')
  const cap = Math.min(p.budget ?? Infinity, f.max_price ?? Infinity)
  const available = cap - (adding ? cart.total : 0)
  if (available < q) return refuse('That quantity exceeds your budget.')
  const search = { ...f, query, limit: model ? 5 : 20 }
  if (adding) search.restaurant_id = current.restaurant_id
  if (Number.isFinite(available)) search.max_price = Math.floor(available / q)

  if (list) search.limit = 100
  return {
    search,
    q,
    f,
    cap,
    editing,
    adding,
    old,
    model,
    plan,
    list,
    offline,
    counts: favourites(s.orders),
    meal:
      list && mealTime && !query && !editing && !adding
        ? requestedMeal(t)
        : null,
    defaultsAllowed,
  }
}

async function choose(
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

async function suggestAlternative({ search, q, f, cap }, p, call) {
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

// Each invocation ends before waiting for the next user message. Commerce
// owns the durable cart and approval state, including the second approval.
const Turn = Annotation.Root({
  decision: Annotation(),
  candidates: Annotation(),
  result: Annotation(),
})

function route({ decision }) {
  if (decision.kind) return END
  if (decision.approve) return 'checkout'
  if (decision.preview) return 'preview'
  if (decision.edit) return 'updateCart'
  return 'search'
}

export async function respond(raw, s, call, confirmation) {
  // Keep the authenticated MCP capability and credentials outside graph state.
  const graph = new StateGraph(Turn)
    .addNode('interpret', async () => ({
      decision: await interpret(raw, s, call, confirmation),
    }))
    .addNode('search', async ({ decision }) => ({
      candidates: (await call('search_restaurants', decision.search)).dishes,
    }))
    .addNode('select', async ({ decision, candidates }) => ({
      result: await choose(decision, candidates),
    }))
    .addNode('alternative', async ({ decision }) => ({
      result: await suggestAlternative(decision, s.profile, call),
    }))
    .addNode('updateCart', async ({ decision, result }) => {
      await call('add_to_cart', result?.edit ?? decision.edit)
      return { result: null }
    })
    .addNode('preview', async () => ({
      result: review(await call('preview_order')),
    }))
    .addNode('checkout', async () => ({
      result: await checkout(call, confirmation),
    }))
    .addEdge(START, 'interpret')
    .addConditionalEdges('interpret', route, [
      END,
      'checkout',
      'preview',
      'updateCart',
      'search',
    ])
    .addEdge('search', 'select')
    .addConditionalEdges(
      'select',
      ({ result }) =>
        result.missing ? 'alternative' : result.edit ? 'updateCart' : END,
      ['alternative', 'updateCart', END],
    )
    .addEdge('updateCart', 'preview')
    .addEdge('alternative', END)
    .addEdge('preview', END)
    .addEdge('checkout', END)
    .compile()
  const { result, decision } = await graph.invoke({ result: null })
  const reply = result ?? decision
  if (!hinglish.test(raw)) return reply
  const p = reply.preview
  if (p) {
    const items = p.items.map((d) => d.quantity + ' × ' + d.name).join(', ')
    const prompt = p.requires_second_confirmation
      ? '₹2,000 se zyada hai. Do baar “haan” kehna hoga.'
      : 'Order karne ke liye “haan” likho.'
    reply.text =
      items +
      ' · ' +
      p.restaurant +
      ' · ₹' +
      p.total +
      ' · ' +
      p.eta_minutes +
      ' min · ' +
      p.address +
      '. ' +
      prompt
  } else if (reply.kind === 'placed') {
    reply.text =
      reply.order.restaurant + ' par order ho gaya! Updates yahin milenge.'
  } else if (reply.kind === 'cleared') {
    reply.text = 'Cart khaali hai. Koi naya order nahi hua.'
  } else if (reply.kind === 'options') {
    reply.choicePrompt =
      'Preview ke liye pehla, doosra ya teesra option chuno. Cart abhi wahi hai.'
    reply.text = reply.text.replace(
      'Choose a number to preview. Your cart is unchanged.',
      reply.choicePrompt,
    )
  }
  return reply
}

async function checkout(call, confirmation) {
  const result = await call('place_order', { confirmation_id: confirmation })
  if (result.second_preview) return review(result.second_preview, true)
  return {
    kind: 'placed',
    order: result.order,
    text:
      'Order placed at ' +
      result.order.restaurant +
      '. I’ll send updates here.',
  }
}
