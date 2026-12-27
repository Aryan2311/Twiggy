import { requestedMeal } from '../../public/meals.js'
import { planner, ProviderUnavailable } from './planner.js'
import { ask, refuse, unavailable } from './replies.js'
import { favourites } from './recommendations.js'

export async function planSearch(
  raw,
  t,
  s,
  { queryText, f, cart, budget, eta },
  { word, q, editing, adding, old },
) {
  const p = s.profile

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
          ...new Set([...f.exclude_allergens, ...(exclude_allergens || [])]),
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
  if (adding) search.restaurant_id = cart.items[0].restaurant_id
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
