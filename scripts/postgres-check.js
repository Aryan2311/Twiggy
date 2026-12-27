import EmbeddedPostgres from 'embedded-postgres'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

// Never run the automated ordering suite against a configured cloud database.
const socket = createServer()
socket.listen(0, '127.0.0.1')
await once(socket, 'listening')
const { port } = socket.address()
await new Promise((resolve) => socket.close(resolve))
const password = randomUUID()
const dir = await mkdtemp(join(tmpdir(), 'twiggy-pg-'))
const pg = new EmbeddedPostgres({
  databaseDir: join(dir, 'cluster'),
  user: 'postgres',
  password,
  port,
  postgresFlags: ['-h', '127.0.0.1'],
  authMethod: 'scram-sha-256',
  persistent: true,
  autoRehydrateSymlinks: true,
  onLog: () => {},
})
try {
  await pg.initialise()
  await pg.start()
  const suite = spawn(
    process.execPath,
    [
      '--test',
      'tests/integration/commerce.test.js',
      'tests/integration/mcp-contract.test.js',
      'tests/integration/persistence.test.js',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_URL: '',
        TWIGGY_TEST_DATABASE_URL:
          'postgresql://postgres:' +
          password +
          '@127.0.0.1:' +
          port +
          '/postgres',
      },
    },
  )
  const [code] = await once(suite, 'close')
  process.exitCode = code ?? 1
} finally {
  await pg.stop()
  await rm(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 250,
  })
}
