import pg from 'pg';
import { config } from './config.ts';

// DATE columns come back as plain 'YYYY-MM-DD' strings, never shifted by the server's timezone.
pg.types.setTypeParser(1082, (v) => v);

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  // Supabase requires TLS. DATABASE_SSL=no-verify encrypts without checking the CA chain
  // (Supabase's CA is not in Node's default store); set DATABASE_SSL_CA to a PEM to verify fully.
  const sslMode = process.env.DATABASE_SSL;
  const ca = process.env.DATABASE_SSL_CA;
  const ssl = ca ? { ca, rejectUnauthorized: true } : sslMode === 'no-verify' ? { rejectUnauthorized: false } : undefined;
  if (!pool) {
    pool = new pg.Pool({ connectionString: config.databaseUrl().replace(/[?&]sslmode=[^&]*/, ''), max: 10, ...(ssl ? { ssl } : {}) });
    // An idle client dropped by the server must not crash the process.
    pool.on('error', (e) => console.error('pg pool error:', e.message));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

/**
 * Run queries as the signed-in end user so that Postgres RLS decides access,
 * exactly like Supabase PostgREST does: role `authenticated` + JWT claims.
 */
export async function withUser<T>(userId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query('set local role authenticated');
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: 'authenticated' })]);
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Worker/service access (bypasses RLS as table owner / service_role). Never exposed to the browser. */
export async function withService<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const out = await fn(client);
    await client.query('commit');
    return out;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
