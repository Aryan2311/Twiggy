import {
  randomBytes,
  randomUUID,
  scrypt,
  createHash,
  timingSafeEqual,
} from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { profile } from '../commerce/schemas.js'

export const hash = (t) => createHash('sha256').update(t).digest('hex')

export function registerAccounts(app, storage) {
  async function register(p, email = null, password = null) {
    const id = randomUUID()
    await storage.addUser(id, email, password, {
      profile: profile.parse(p),
      orders: [],
      lines: [],
    })
    return id
  }
  async function session(id) {
    const token = randomBytes(32).toString('hex')
    await storage.addSession(hash(token), id, Date.now() + 86400000)
    return { token }
  }

  app.post('/api/eval/token', async (req, res) =>
    res.json(await session(await register(req.body))),
  )
  app.post(['/api/signup', '/api/login'], async (req, res) => {
    const email = z
      .string()
      .email()
      .max(180)
      .parse(req.body.email)
      .toLowerCase()
    const password = z.string().min(8).max(128).parse(req.body.password)
    const user = await storage.findUser(email)
    const salt = user?.password.split('.')[0] ?? randomUUID()
    const key = await promisify(scrypt)(password, salt, 64)
    if (req.path.endsWith('signup') && !user)
      return res.json(
        await session(
          await register(
            req.body.profile,
            email,
            salt + '.' + key.toString('hex'),
          ),
        ),
      )
    if (
      !user ||
      req.path.endsWith('signup') ||
      !timingSafeEqual(key, Buffer.from(user.password.split('.')[1], 'hex'))
    )
      return res
        .status(401)
        .json({ error: 'Invalid login or email already registered.' })
    res.json(await session(user.id))
  })
}
export function requireSession(storage) {
  return async (req, res, next) => {
    req.token = req.headers.authorization?.match(
      /^Bearer ([a-f0-9]{64})$/i,
    )?.[1]
    req.uid = req.token && (await storage.authenticate(hash(req.token)))
    if (!req.uid) return res.status(401).json({ error: 'Sign in again.' })
    next()
  }
}
