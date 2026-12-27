import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('a fresh process recovers the session, cart and order', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'twiggy-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  let token, orderId
  for (let pass = 0; pass < 3; pass++) {
    const child = spawn(process.execPath, ['server.js'], {
      env: {
        ...process.env,
        DATABASE_URL: process.env.TWIGGY_TEST_DATABASE_URL || '',
        LLM_API_KEY: '',
        PORT: '0',
        DB_PATH: join(dir, 'test.sqlite'),
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const closed = once(child, 'close')
    try {
      const [chunk] = await Promise.race([
        once(child.stdout, 'data'),
        closed.then(() => {
          throw Error('Server failed to start')
        }),
      ])
      const port = /Twiggy on port (\d+)/.exec(chunk)[1]
      const request = async (path, body) => {
        const response = await fetch('http://127.0.0.1:' + port + path, {
          method: body ? 'POST' : 'GET',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
        })
        assert.equal(response.status, 200)
        return response.json()
      }
      assert.equal((await request('/health')).ok, true)
      if (pass === 0) {
        token = (
          await request('/api/eval/token', {
            city: 'Bengaluru',
            diet: 'veg',
            allergens: ['peanut'],
          })
        ).token
        await request('/api/add_to_cart', { dish_id: 'D0001' })
      } else if (pass === 1) {
        assert.equal((await request('/api/me')).cart.items[0].id, 'D0001')
        const { confirmation_id } = await request('/api/preview_order', {})
        orderId = (await request('/api/place_order', { confirmation_id })).order
          .order_id
      } else {
        const { cart, latest } = await request('/api/me')
        assert.equal(cart.total, 0)
        assert.equal(latest.order_id, orderId)
        assert.equal(latest.items[0].id, 'D0001')
      }
    } finally {
      child.kill()
      await closed
    }
  }
})
