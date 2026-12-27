import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { run } from '../commerce/operations.js'
import { hash } from './auth.js'

export function registerGuestAccess(app, { get, mutate }) {
  // The invite is an add-only capability. Never return the host's cart object,
  // profile, address, order history or checkout credentials to this endpoint.
  app.post('/api/group/guest', async (req, res) => {
    const { invite, dish_id, quantity } = z
      .object({
        invite: z.string().regex(/^[0-9a-f-]{36}\.[a-f0-9]{64}$/),
        dish_id: z.string().min(1).max(64).optional(),
        quantity: z.number().int().min(1).max(10).default(1),
      })
      .strict()
      .parse(req.body)
    const [id, secret] = invite.split('.')
    const valid = (s) =>
      s.group?.expires > Date.now() && s.group.digest === hash(secret)
    function view(s) {
      if (!valid(s)) throw Error('Closed')
      const cart = run(s, 'view_cart', {})
      const { restaurant_id } = cart.items[0]
      const filters = { ...s.constraints }
      // Guests can browse the kitchen beyond the host's initial dish search.
      delete filters.dish_query
      const { dishes } = run(s, 'get_menu', { ...filters, restaurant_id })
      const remaining =
        Math.min(s.profile.budget ?? Infinity, filters.max_price ?? Infinity) -
        cart.total
      return {
        restaurant: cart.restaurant,
        expires: s.group.expires,
        total: cart.total,
        items: cart.items.map(({ name, quantity, price }) => ({
          name,
          quantity,
          price,
        })),
        dishes: dishes
          .filter((d) => d.price <= remaining)
          .map(({ id, name, price, allergens, veg_type, jain_friendly }) => ({
            id,
            name,
            price,
            allergens,
            veg_type,
            jain_friendly,
          })),
      }
    }
    try {
      const s = await get(id)
      if (!valid(s)) throw Error('Closed')
      if (!dish_id) return res.json(view(s))
      const result = await mutate(id, (current) => {
        if (!valid(current)) throw Error('Closed')
        run(current, 'add_to_cart', { action: 'add', dish_id, quantity })
        return view(current)
      })
      res.json(result)
    } catch {
      res.status(400).json({
        error:
          'Link closed or item unavailable within the host’s limits. Refresh to check.',
      })
    }
  })
}
export function registerSharing(app, { mutate }) {
  app.post('/api/group', async (req, res) => {
    const { action } = z
      .object({ action: z.enum(['start', 'end']) })
      .strict()
      .parse(req.body)
    res.json(
      await mutate(req.uid, (s) => {
        if (action === 'end') {
          delete s.group
          return {}
        }
        if (!s.lines.length) throw Error('Pick a dish first')
        const secret = randomBytes(32).toString('hex')
        s.group = { digest: hash(secret), expires: Date.now() + 30 * 60 * 1000 }
        return { invite: req.uid + '.' + secret, expires: s.group.expires }
      }),
    )
  })
}
