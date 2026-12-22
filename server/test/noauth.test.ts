import { afterAll, describe, expect, it } from 'vitest';
import { resetTestDb } from './helpers.ts';

resetTestDb('planguard_test_noauth');
process.env.SUPABASE_JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.SCHEDULER_TOKEN = 'x'.repeat(40);
process.env.RELAY_TOKEN = 'r'.repeat(40);
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../src/api/app.ts');
const { closePool } = await import('../src/lib/db.ts');

const routes: { method: string; url: string }[] = [];
const app = await buildApp({ onRoute: (r) => { for (const m of [r.method].flat()) if (m !== 'HEAD' && m !== 'OPTIONS') routes.push({ method: m, url: r.url }); } });
afterAll(async () => { await app.close(); await closePool(); });

// Only these answer without a sign-in: health, the relay's public install files (no secrets), and token-only internal routes.
const PUBLIC = new Set(['GET /api/health', 'GET /relay/setup.sh', 'GET /relay/complot-relay.mjs']);

describe('nothing opens without a sign-in', () => {
  it('every other route refuses a request with no token, a bad token or an expired token', async () => {
    expect(routes.length).toBeGreaterThan(30);
    const fill = (u: string) => u.replace(/:(\w+)/g, (_m, k) => (k === 'id' ? '1' : 'X'));
    const open: string[] = [];
    for (const r of routes) {
      if (PUBLIC.has(`${r.method} ${r.url}`)) continue;
      for (const auth of [undefined, 'Bearer nonsense', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4IiwiZXhwIjoxfQ.x']) {
        const res = await app.inject({ method: r.method as any, url: fill(r.url), headers: auth ? { authorization: auth } : {} });
        if (![401, 403, 503].includes(res.statusCode)) open.push(`${r.method} ${r.url} → ${res.statusCode}`);
      }
    }
    expect(open).toEqual([]);
  });
});
