import assert from 'node:assert/strict'

assert(process.env.DATABASE_URL, 'Set DATABASE_URL for the hosted check.')
process.env.TWIGGY_TEST_DATABASE_URL = process.env.DATABASE_URL
await import('../tests/integration/persistence.test.js')
