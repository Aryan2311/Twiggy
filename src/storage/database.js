import { Pool } from 'pg'

// Keep network and model calls outside transactions. The callback is synchronous.
function change(state, fn, turn) {
  if (turn && turn.revision !== (state.revision ?? 0))
    throw Error(
      'Your cart or profile changed. Review the current cart and retry.',
    )
  const result = fn(state)
  state.revision = (state.revision ?? 0) + 1
  return result
}

export async function openStorage(
  { DATABASE_URL: url, DB_PATH: path } = process.env,
) {
  const pg = Boolean(url)
  let db, pool
  if (pg) {
    const endpoint = new URL(url)
    if (!['postgres:', 'postgresql:'].includes(endpoint.protocol))
      throw Error('Invalid database scheme')
    if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
      endpoint.searchParams.set('sslmode', 'verify-full')
    }
    pool = new Pool({
      connectionString: endpoint.href,
      max: 4,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 10000,
      allowExitOnIdle: true,
    })
    pool.on('error', () => console.error('Idle database connection closed'))
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(82917451)')
      await client.query(`
        CREATE TABLE IF NOT EXISTS twiggy_users (
          id UUID PRIMARY KEY, email TEXT UNIQUE, password TEXT,
          state JSONB NOT NULL CHECK (jsonb_typeof(state) = 'object')
        );
        CREATE TABLE IF NOT EXISTS twiggy_sessions (
          hash TEXT PRIMARY KEY, uid UUID NOT NULL REFERENCES twiggy_users(id) ON DELETE CASCADE,
          expires BIGINT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS twiggy_sessions_expiry ON twiggy_sessions(expires)
      `)
      await client.query('COMMIT')
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  } else {
    if (process.env.VERCEL) throw Error('DATABASE_URL is required on Vercel')
    const { DatabaseSync } = await import('node:sqlite')
    db = new DatabaseSync(path || 'twiggy.sqlite')
    db.exec(
      'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,state TEXT); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT,expires INTEGER)',
    )
  }
  const users = pg ? 'twiggy_users' : 'users',
    sessions = pg ? 'twiggy_sessions' : 'sessions'
  // Only static statements below use ? placeholders. Values are always bound.
  async function query(sql, values) {
    if (!pg) return db.prepare(sql).all(...values)
    let n = 0
    return (
      await pool.query(
        sql.replaceAll('?', () => '$' + ++n),
        values,
      )
    ).rows
  }
  async function get(id) {
    const [row] = await query(`SELECT state FROM ${users} WHERE id=?`, [id])
    return pg ? row.state : JSON.parse(row.state)
  }
  async function mutate(id, fn, turn) {
    if (!pg) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const state = JSON.parse(
          db.prepare('SELECT state FROM users WHERE id=?').get(id).state,
        )
        const result = change(state, fn, turn)
        db.prepare('UPDATE users SET state=? WHERE id=?').run(
          JSON.stringify(state),
          id,
        )
        db.exec('COMMIT')
        if (turn) turn.revision = state.revision
        return result
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    }
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const {
        rows: [{ state }],
      } = await client.query(
        'SELECT state FROM twiggy_users WHERE id=$1 FOR UPDATE',
        [id],
      )
      const result = change(state, fn, turn)
      await client.query('UPDATE twiggy_users SET state=$1 WHERE id=$2', [
        state,
        id,
      ])
      await client.query('COMMIT')
      if (turn) turn.revision = state.revision
      return result
    } catch (e) {
      await client.query('ROLLBACK')
      throw e
    } finally {
      client.release()
    }
  }
  return {
    get,
    mutate,
    addUser: (id, email, password, state) =>
      query(`INSERT INTO ${users}(id,email,password,state) VALUES(?,?,?,?)`, [
        id,
        email,
        password,
        JSON.stringify(state),
      ]),
    findUser: async (email) =>
      (
        await query(`SELECT id,password FROM ${users} WHERE email=?`, [email])
      )[0],
    addSession: (hash, id, expires) =>
      query(`INSERT INTO ${sessions}(hash,uid,expires) VALUES(?,?,?)`, [
        hash,
        id,
        expires,
      ]),
    authenticate: async (hash) =>
      (
        await query(`SELECT uid FROM ${sessions} WHERE hash=? AND expires>?`, [
          hash,
          Date.now(),
        ])
      )[0]?.uid,
    logout: (hash) => query(`DELETE FROM ${sessions} WHERE hash=?`, [hash]),
    close: () => (pg ? pool.end() : db.close()),
  }
}
