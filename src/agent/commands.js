import { ask, refuse } from './replies.js'

export async function handleCommand(raw, t, s, call, confirmation) {
  // Match the raw reply because normalization also handles Hindi exclusions.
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
}
