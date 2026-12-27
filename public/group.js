const get = (id) => document.getElementById(id)
const invite = location.hash.slice(1)
const notice = get('notice'),
  menu = get('menu'),
  shared = get('shared')
let busy = false,
  last = ''
function add(parent, tag, text, cls = '') {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  parent.append(node)
  return node
}
function render(data) {
  get('kitchen').textContent = data.restaurant + ' · Group order'
  shared.hidden = menu.hidden = false
  shared.replaceChildren()
  menu.replaceChildren()
  add(shared, 'strong', 'Shared cart · ₹' + data.total)
  for (const item of data.items) {
    const row = add(shared, 'div', '', 'row')
    add(row, 'span', item.quantity + ' × ' + item.name)
    add(row, 'b', '₹' + item.price * item.quantity)
  }
  add(
    shared,
    'small',
    'Only the host can edit or confirm. Sharing ends at ' +
      new Date(data.expires).toLocaleTimeString() +
      '.',
  )
  add(menu, 'strong', 'Add a dish')
  add(
    menu,
    'small',
    'Filtered for the host. Check your own allergens before adding. Labels do not cover cross-contact.',
  )
  if (!data.dishes.length)
    add(menu, 'p', 'No more dishes fit the host’s limits.')
  for (const dish of data.dishes) {
    const row = add(menu, 'div', '', 'row')
    const info = add(row, 'div', dish.name + ' · ₹' + dish.price)
    add(
      info,
      'small',
      dish.veg_type +
        (dish.jain_friendly ? ' · Jain' : '') +
        ' · ' +
        (dish.allergens.length
          ? 'Contains ' + dish.allergens.join(', ').replaceAll('_', ' ')
          : 'No allergens listed'),
    )
    const button = add(row, 'button', '+ Add', 'primary')
    button.setAttribute('aria-label', 'Add ' + dish.name)
    button.onclick = () => update(dish)
  }
}
async function update(dish) {
  if (busy) return
  busy = true
  if (dish) menu.querySelectorAll('button').forEach((b) => (b.disabled = true))
  try {
    const response = await fetch('/api/group/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite, dish_id: dish?.id }),
    })
    if (!response.ok) throw Error()
    const data = await response.json()
    const snapshot = JSON.stringify(data)
    if (snapshot !== last) {
      render(data)
      notice.textContent = dish
        ? dish.name + ' added.'
        : last
          ? 'Shared cart updated.'
          : 'You’re invited! Add a dish for the host to review.'
      last = snapshot
    }
  } catch {
    notice.textContent =
      'Could not update the cart. Check the link, connection or host’s limits. '
    add(notice, 'button', 'Refresh').onclick = () => update()
    last = ''
    menu.hidden = shared.hidden = true
  } finally {
    busy = false
  }
}
await update()
setInterval(() => {
  if (!document.hidden && !menu.hidden) update()
}, 6000)
