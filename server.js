import express from 'express'
import { z } from 'zod'
import { openStorage } from './src/storage/database.js'
import { tools } from './src/commerce/schemas.js'
import { message } from './src/errors.js'
import { createExecutor } from './src/commerce/service.js'
import { registerAccounts, requireSession } from './src/routes/auth.js'
import { registerGuestAccess, registerSharing } from './src/routes/groups.js'
import { registerProfile } from './src/routes/profile.js'
import { registerChat } from './src/routes/chat.js'
import { registerMcp } from './src/mcp/server.js'

const app = express()
const storage = await openStorage()

const execute = createExecutor(storage)
app.use(express.json({ limit: '24kb' }), express.static('public'))
app.get('/', (_, res) => res.redirect('/index.html'))
app.get('/health', (_, res) => res.json({ ok: true }))
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.headers.host
  )
    return res.sendStatus(403)
  next()
})

registerAccounts(app, storage)
registerGuestAccess(app, storage)

// All remaining endpoints require a user-scoped bearer token.
app.use(requireSession(storage))
registerProfile(app, storage)
registerSharing(app, storage)
const createMcp = registerMcp(app, execute)
registerChat(app, storage, createMcp)
for (const name of Object.keys(tools))
  app.post('/api/' + name, async (req, res) =>
    res.json(await execute(req.uid, name, req.body ?? {})),
  )

app.use((err, req, res, _next) =>
  res.status(400).json({
    error:
      err instanceof z.ZodError
        ? message(err)
        : 'Invalid request or unavailable action.',
  }),
)
export default app
export const server = process.env.VERCEL
  ? null
  : app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0', () =>
      console.log('Twiggy on port', server.address().port),
    )

server?.once('close', () => storage.close())
