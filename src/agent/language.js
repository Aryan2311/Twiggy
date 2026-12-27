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

export function normalizeRequest(raw) {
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

export function localize(raw, reply) {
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
