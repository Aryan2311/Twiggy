import { setupVoice } from './voice.js'
import { currentMeal } from './meals.js'
const $ = (id) => document.getElementById(id)
const dialog = document.querySelector('dialog')
const labels = {
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
  nonveg: 'Non-vegetarian',
}
let token = sessionStorage.token,
  me,
  mode,
  confirmation,
  busy = false
const guest = { city: 'Bengaluru', diet: 'veg', allergens: [] }
async function api(path, body, method = body ? 'POST' : 'GET') {
  const r = await fetch('/api/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw Error((await r.json()).error)
  return r.headers.get('content-type').includes('application/json')
    ? r.json()
    : r
}
function el(parent, tag, text, cls = '') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  parent.append(n)
  return n
}
function row(parent, a, b) {
  const r = el(parent, 'div', '', 'row')
  el(r, 'span', a)
  el(r, 'b', b)
}
function bottom() {
  $('scroll').scrollTop = $('scroll').scrollHeight
}
function bubble(text, cls = '') {
  $('intro').hidden = true
  const b = el($('messages'), 'div', text, 'bubble ' + cls)
  bottom()
  return b
}
async function refresh(next) {
  const data = next ?? (await api('me'))
  if (me && data.revision < me.revision) return
  me = data
  const { profile: p, cart: c } = me
  $('cityName').textContent = p.city
  $('accountName').textContent = sessionStorage.member ? 'Account' : 'Sign in'
  $('account').setAttribute('aria-label', $('accountName').textContent)
  $('status').textContent = 'Online'
  const prefs = $('prefs'),
    basket = $('basket')
  prefs.replaceChildren()
  basket.replaceChildren()
  row(prefs, 'Diet', labels[p.diet])
  row(prefs, 'Budget', p.budget ? '₹' + p.budget : 'No limit')
  row(
    prefs,
    'Allergens',
    p.allergens.join(', ').replaceAll('_', ' ') || 'None set',
  )
  row(prefs, 'Deliver to', p.address || p.city + ' centre')
  const count = c.items.reduce((n, d) => n + d.quantity, 0)
  $('count').textContent = count + (count === 1 ? ' item' : ' items')
  $('badge').textContent = count
  $('cartToggle').setAttribute(
    'aria-label',
    'Open cart, ' + $('count').textContent,
  )
  if (!count) {
    basket.innerHTML =
      '<div class="empty"><svg viewBox="0 0 90 85" fill="none" stroke="#453d32" stroke-width="2.6" stroke-linejoin="round"><circle cx="45" cy="43" r="40" fill="#fff2df" stroke="none"/><path fill="#ffd58c" d="M24 31h42l5 39H19z"/><path d="M35 38V25a10 10 0 0120 0v13M37 50v3m16-3v3m-12 5q4 4 8 0"/></svg><b>Your cart is empty</b><p>Pick a dish to start a solo<br>or group order.</p></div>'
    return
  }
  el(basket, 'strong', c.restaurant)
  for (const d of c.items) {
    row(basket, d.name, '₹' + d.price * d.quantity)
    el(
      basket,
      'small',
      d.veg_type +
        ' · Spice ' +
        d.spice_level +
        '/5 · ' +
        (d.allergens.join(', ') || 'No allergens listed'),
    )
    const stepper = el(basket, 'div', '', 'stepper')
    function adjust(symbol, command) {
      const control = el(stepper, 'button', symbol)
      control.setAttribute('aria-label', command + ' ' + d.name)
      control.onclick = () => chat(command + ' ' + d.name)
    }
    adjust('−', 'Remove one')
    el(stepper, 'span', d.quantity)
    adjust('+', 'Add one more')
  }
  el(basket, 'hr', '')
  row(basket, 'Total', '₹' + c.total)
  el(basket, 'p', c.eta_minutes + ' min · ' + c.address)
  el(basket, 'button', 'Review order →', 'primary').onclick = () =>
    chat('Preview order')
  el(basket, 'button', 'Clear cart').onclick = () => chat('Clear cart')
  const group = el(basket, 'div', '', 'invite')
  const active = me.groupExpires
  el(group, 'strong', active ? 'Group order open' : 'Ordering together?')
  el(
    group,
    'p',
    active
      ? 'Anyone with the link can view and add dishes until ' +
          new Date(active).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }) +
          '. Only you can check out.'
      : 'Create a 30-minute link so friends can view this cart and add dishes from this kitchen.',
  )
  const note = el(group, 'small', '')
  note.setAttribute('role', 'status')
  if (active && sessionStorage.inviteExpiry === String(active)) {
    const link = el(group, 'input', '')
    link.readOnly = true
    link.setAttribute('aria-label', 'Group invite link')
    link.value = location.origin + '/group.html#' + sessionStorage.invite
    link.onclick = () => link.select()
    el(group, 'button', 'Copy link').onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.value)
        note.textContent = 'Link copied'
      } catch {
        link.select()
        note.textContent = 'Select and copy this link.'
      }
    }
  } else {
    el(group, 'button', active ? 'Replace link' : 'Start group order').onclick =
      () => changeGroup('start')
  }
  if (active)
    el(group, 'button', 'End sharing').onclick = () => changeGroup('end')
  async function changeGroup(action) {
    if (busy) return
    const buttons = group.querySelectorAll('button')
    buttons.forEach((b) => (b.disabled = true))
    try {
      const result = await api('group', { action })
      sessionStorage.invite = result.invite ?? ''
      sessionStorage.inviteExpiry = result.expires ?? ''
      await refresh()
    } catch {
      buttons.forEach((b) => (b.disabled = false))
      note.textContent = 'Could not update sharing. Please retry.'
    }
  }
}
setInterval(async () => {
  if (!me?.groupExpires || busy || document.hidden) return
  const before = me
  try {
    const next = await api('me')
    $('groupSync').hidden = true
    if (
      busy ||
      before !== me ||
      (next.revision === me.revision && next.groupExpires === me.groupExpires)
    )
      return
    if (JSON.stringify(next.cart.items) !== JSON.stringify(me.cart.items)) {
      confirmation = null
      $('messages')
        .querySelectorAll('button')
        .forEach((b) => (b.disabled = true))
      voice.stop()
      bubble(
        'Group cart updated. Review the new total of ₹' +
          next.cart.total +
          ' before confirming.',
      )
    }
    await refresh(next)
  } catch {
    $('groupSync').hidden = !me?.groupExpires
  }
}, 5000)
async function stream(response, fn) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let rest = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) return
    const lines = (rest + value).split('\n')
    rest = lines.pop()
    for (const line of lines)
      if (line && !line.startsWith(':'))
        fn(JSON.parse(line.replace(/^data: /, '')))
  }
}
function drawer(show) {
  $('side').classList.toggle('open', show)
  $('shade').hidden = !show
  $('cartToggle').setAttribute('aria-expanded', String(show))
  document.querySelector('section').inert = show
  if (show) $('closeCart').focus()
}
$('cartToggle').onclick = () => drawer(true)
$('shade').onclick = $('closeCart').onclick = () => drawer(false)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !dialog.open) drawer(false)
})
matchMedia('(max-width: 880px)').onchange = () => drawer(false)
function renderChoices(choices) {
  const cards = el($('messages'), 'div', '', 'picks')
  for (const [index, d] of choices.entries()) {
    const card = el(cards, 'button', '', 'meal')
    el(
      card,
      'span',
      { veg: 'Vegetarian', egg: 'Egg', nonveg: 'Non-veg' }[d.veg_type],
      'tag ' + d.veg_type,
    )
    el(card, 'b', (d.quantity > 1 ? d.quantity + ' × ' : '') + d.name)
    el(
      card,
      'small',
      '★ ' +
        d.rating +
        ' · ' +
        d.eta_minutes +
        ' min · Spice ' +
        d.spice_level +
        '/5',
    )
    el(
      card,
      'small',
      d.allergens.length
        ? 'Contains ' + d.allergens.join(', ').replaceAll('_', ' ')
        : 'No allergens listed',
    )
    if (d.usual) el(card, 'small', 'Ordered before')
    el(card, 'span', 'Preview ₹' + d.price * d.quantity + ' →', 'price')
    card.onclick = () => chat('Option ' + (index + 1))
  }
}
let previousStatus
async function listen() {
  try {
    await stream(await api('events'), (o) => {
      $('orderSync').hidden = true
      if (o) {
        const panel = $('tracking')
        panel.hidden = false
        panel.replaceChildren()
        el(panel, 'b', o.restaurant)
        el(panel, 'p', o.status.replaceAll('_', ' ') + ' · ₹' + o.total)
        const progress =
          [
            'PLACED',
            'ACCEPTED',
            'PREPARING',
            'OUT_FOR_DELIVERY',
            'DELIVERED',
          ].indexOf(o.status) + 1
        if (progress) {
          const meter = el(panel, 'progress', '')
          meter.max = 5
          meter.value = progress
          meter.setAttribute('aria-label', 'Order progress')
        }
        if (
          previousStatus &&
          previousStatus !== o.status &&
          o.status !== 'PLACED'
        )
          bubble('Order update · ' + o.status.replaceAll('_', ' '))
        previousStatus = o.status
        if (['PLACED', 'ACCEPTED'].includes(o.status))
          el(panel, 'button', 'Cancel order').onclick = () =>
            chat('Cancel order')
      }
    })
  } catch {
    $('orderSync').hidden =
      !previousStatus || ['DELIVERED', 'CANCELLED'].includes(previousStatus)
  }
  setTimeout(listen, 5000)
}
async function chat(text) {
  if (busy || !me || !text.trim()) return
  voice.stop()
  $('mic').disabled = true
  drawer(false)
  busy = true
  $('send').disabled = true
  $('prompt').value = ''
  $('messages')
    .querySelectorAll('button')
    .forEach((b) => (b.disabled = true))
  bubble(text, 'user')
  const trace = el($('messages'), 'details', '')
  const summary = el(trace, 'summary', 'Checking…')
  const b = bubble('…')
  let n = 0,
    answer = '',
    preview,
    choices,
    choicePrompt,
    offline
  try {
    const response = await api('chat', { text, confirmation_id: confirmation })
    confirmation = null
    await stream(response, (e) => {
      if (e.tool) {
        el(trace, 'div', e.tool + ' ' + JSON.stringify(e.args))
        summary.textContent =
          '✓ ' +
          ++n +
          (n === 1 ? ' tool call · ' : ' tool calls · ') +
          e.tool.replaceAll('_', ' ')
      }
      if (e.preview) preview = e.preview
      if (e.choices) {
        choices = e.choices
        choicePrompt = e.choicePrompt
        offline = e.offline
      }
      if (e.text) {
        answer += e.text
        b.textContent = choices
          ? offline
            ? 'The AI service is busy. Pick a menu match to preview.'
            : choicePrompt ||
              'Pick a meal to preview. Your cart hasn’t changed.'
          : answer
      }
      bottom()
    })
    if (!n) trace.remove()
    await refresh()
    if (choices) renderChoices(choices)
    voice.reply(answer, preview)
    if (preview) {
      confirmation = preview.confirmation_id
      const actions = el($('messages'), 'div', '', 'actions')
      el(
        actions,
        'button',
        preview.requires_second_confirmation
          ? 'Yes, review again'
          : 'Yes, confirm ₹' + preview.total,
        'primary',
      ).onclick = () => chat('yes')
      el(actions, 'button', 'Clear cart').onclick = () => chat('clear cart')
    }
    bottom()
  } catch (e) {
    b.textContent = e.message
  } finally {
    busy = false
    $('mic').disabled = false
    $('send').disabled = false
    if (matchMedia('(pointer:fine)').matches) $('prompt').focus()
  }
}
$('compose').onsubmit = (e) => {
  e.preventDefault()
  chat($('prompt').value)
}
for (const b of $('ideas').children) b.onclick = () => chat(b.dataset.query)
function updateMeal() {
  $('mealNow').textContent = currentMeal().label + ' picks →'
}
updateMeal()
setInterval(updateMeal, 60000)
document.addEventListener('visibilitychange', updateMeal)
$('mealNow').onclick = () => chat('What should I eat right now?')
$('reset').onclick = () => {
  voice.stop()
  if (!busy) {
    confirmation = null
    $('messages').replaceChildren()
    $('intro').hidden = false
  }
}
for (const name of [
  'peanut',
  'tree_nut',
  'dairy',
  'egg',
  'soy',
  'gluten',
  'shellfish',
]) {
  const label = el($('allergies'), 'label', '')
  const box = el(label, 'input', '')
  box.type = 'checkbox'
  box.value = name
  label.append(name.replace('_', ' '))
}
const boxes = [...$('allergies').querySelectorAll('input')]
function open(modeName) {
  if (!me || busy) return
  voice.stop()
  mode = modeName
  $('email').disabled = $('password').disabled = mode === 'edit'
  for (const input of $('profile').querySelectorAll('input,select'))
    input.disabled = mode === 'login'
  $('auth').hidden = mode === 'edit'
  $('profile').hidden = mode === 'login'
  $('toggle').hidden = mode === 'edit'
  $('logout').hidden = !sessionStorage.member
  $('title').textContent = $('save').textContent = {
    edit: 'Save profile',
    login: 'Sign in',
    signup: 'Create account',
  }[mode]
  $('toggle').textContent =
    mode === 'login' ? 'Create an account' : 'Sign in instead'
  $('error').textContent = ''
  for (const id of ['address', 'lat', 'lng', 'diet', 'budget'])
    $(id).value = me.profile[id] ?? ''
  $('locationCity').value = me.profile.city
  boxes.forEach((b) => (b.checked = me.profile.allergens.includes(b.value)))
  if (!dialog.open) dialog.showModal()
}
$('edit').onclick = $('city').onclick = () => open('edit')
$('account').onclick = () => open(sessionStorage.member ? 'edit' : 'login')
$('toggle').onclick = () => open(mode === 'login' ? 'signup' : 'login')
$('close').onclick = () => dialog.close()
$('logout').onclick = async () => {
  await api('logout', {})
  sessionStorage.clear()
  location.reload()
}
$('settings').onsubmit = async (e) => {
  e.preventDefault()
  const profile = {
    city: $('locationCity').value,
    diet: $('diet').value,
    address: $('address').value || undefined,
    allergens: boxes.filter((b) => b.checked).map((b) => b.value),
  }
  for (const id of ['lat', 'lng', 'budget'])
    if ($(id).value) profile[id] = Number($(id).value)
  try {
    if (mode === 'edit') await api('profile', profile, 'PUT')
    else {
      const r = await api(mode, {
        email: $('email').value,
        password: $('password').value,
        profile,
      })
      sessionStorage.token = r.token
      sessionStorage.member = '1'
    }
    location.reload()
  } catch (e) {
    $('error').textContent = e.message
  }
}
const voice = setupVoice(window, $)
window.addEventListener('pagehide', voice.stop)
try {
  if (!token)
    token = sessionStorage.token = (await api('eval/token', guest)).token
  await refresh()
  listen()
} catch (e) {
  $('status').textContent = 'Offline'
  sessionStorage.clear()
  bubble('Could not load your session. Refresh to retry. ' + e.message)
}
