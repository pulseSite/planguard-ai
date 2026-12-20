// LOCAL DEVELOPMENT ONLY: create a local auth user (if missing) and print an HS256 token
// signed with SUPABASE_JWT_SECRET, so the UI can be used without a Supabase project.
//   npm run dev-token -w server -- --email dev@example.com
import { parseArgs } from 'node:util';
import { SignJWT } from 'jose';
import { withService, closePool } from '../lib/db.ts';

if (process.env.NODE_ENV === 'production') throw new Error('dev-token is disabled in production');
const { values } = parseArgs({ options: { email: { type: 'string', default: 'dev@planguard.local' } } });
const secret = process.env.SUPABASE_JWT_SECRET;
if (!secret) throw new Error('SUPABASE_JWT_SECRET is required');
const id = await withService(async (c) => {
  const r = await c.query<{ id: string }>(`insert into auth.users (email) values ($1) on conflict (email) do update set email = excluded.email returning id`, [values.email]);
  return r.rows[0]!.id;
});
const token = await new SignJWT({ email: values.email, role: 'authenticated' })
  .setProtectedHeader({ alg: 'HS256' }).setSubject(id).setAudience('authenticated').setIssuedAt().setExpirationTime('12h')
  .sign(new TextEncoder().encode(secret));
console.log(token);
await closePool();
