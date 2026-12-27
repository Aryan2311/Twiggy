import { profile } from '../commerce/schemas.js'
import { run } from '../commerce/operations.js'
import { status } from '../commerce/orders.js'
import { hash } from './auth.js'

export function registerProfile(app, storage) {
  const { get, mutate } = storage
  app.post('/api/logout', async (req, res) => {
    await storage.logout(hash(req.token))
    res.json({})
  })

  app.get('/api/me', async (req, res) => {
    const s = await get(req.uid),
      o = s.orders[0]
    res.json({
      profile: s.profile,
      groupExpires: s.group?.expires > Date.now() ? s.group.expires : null,
      revision: s.revision ?? 0,
      cart: run(s, 'view_cart', {}),
      latest: o && { ...o, status: status(o) },
    })
  })
  app.put('/api/profile', async (req, res) =>
    res.json(
      await mutate(req.uid, (s) => {
        Object.assign(s, {
          profile: profile.parse(req.body),
          group: null,
          lines: [],
          pending: null,
          offer: null,
          constraints: {},
        })
        return s.profile
      }),
    ),
  )

  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
    let last = ''
    let timer
    const until = Date.now() + 55000
    async function tick() {
      try {
        const o = (await get(req.uid)).orders[0]
        if (res.destroyed) return
        const data = JSON.stringify(o ? { ...o, status: status(o) } : null)
        res.write(data === last ? ': tick\n\n' : 'data: ' + data + '\n\n')
        last = data
        if (Date.now() >= until) return res.end()
        timer = setTimeout(
          tick,
          o && !['CANCELLED', 'DELIVERED'].includes(status(o)) ? 2000 : 12000,
        )
      } catch {
        res.end()
      }
    }
    res.on('close', () => clearTimeout(timer))
    void tick()
  })
}
