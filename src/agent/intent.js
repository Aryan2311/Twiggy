import { normalizeRequest } from './language.js'
import { handleCommand } from './commands.js'
import { parseConstraints } from './constraints.js'
import { bundle } from './bundle.js'
import { planSearch } from './search.js'
import { favourites } from './recommendations.js'
import { ask } from './replies.js'

export async function interpret(raw, s, call, confirmation) {
  const t = normalizeRequest(raw)
  const p = s.profile

  const command = await handleCommand(raw, t, s, call, confirmation)
  if (command) return command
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
  const q = word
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

  const parsed = await parseConstraints(t, s, call, {
    editing,
    adding,
    refining,
  })
  if (parsed.kind) return parsed
  const { queryText, f, cart } = parsed
  if (!editing && /[+&,]|\b(?:and|plus|aur)\b/.test(queryText)) {
    const result = await bundle(queryText, f, adding ? cart : null, p, call)
    if (result) return result
  }

  return planSearch(raw, t, s, parsed, { word, q, editing, adding, old })
}
