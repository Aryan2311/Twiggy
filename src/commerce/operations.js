import { z } from 'zod'
import { tools } from './schemas.js'
import { search } from './catalogue.js'
import { summary, updateCart } from './cart.js'
import { handleOrder } from './orders.js'

export function run(s, name, input, now = Date.now()) {
  const a = z.object(tools[name][1]).strict().parse(input)

  switch (name) {
    case 'search_restaurants':
    case 'get_menu':
      return search(s.profile, a, name === 'get_menu')
    case 'view_cart':
      return summary(s)
    case 'add_to_cart':
      return updateCart(s, a)
    case 'preview_order':
    case 'place_order':
    case 'track_order':
    case 'cancel_order':
      return handleOrder(s, name, a, now)
    default:
      throw Error('Unsupported commerce operation.')
  }
}
