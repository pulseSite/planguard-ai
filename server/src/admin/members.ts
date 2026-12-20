// Admin CLI (service credentials only). Invite-only: there is no public sign-up.
//   npm run member -w server -- create-workspace --name "PlanGuard"
//   npm run member -w server -- add --email someone@example.com --role owner
//   npm run member -w server -- remove --email someone@example.com
// In production the user is first invited from Supabase (Auth → Invite user); this links them to the workspace.
import { parseArgs } from 'node:util';
import { withService, closePool } from '../lib/db.ts';

const [cmd, ...rest] = process.argv.slice(2);
const { values } = parseArgs({ args: rest, options: { email: { type: 'string' }, role: { type: 'string', default: 'member' }, name: { type: 'string' } } });

await withService(async (c) => {
  if (cmd === 'create-workspace') {
    const w = await c.query('insert into workspaces (name) values ($1) returning id', [values.name ?? 'PlanGuard']);
    await c.query(`insert into watchlists (workspace_id, name, rules) values ($1, 'כל האירועים בדחיפות גבוהה', '{"min_significance":"high"}')`, [w.rows[0].id]);
    console.log(`workspace ${w.rows[0].id}`);
    return;
  }
  const u = await c.query<{ id: string }>('select id from auth.users where lower(email) = lower($1)', [values.email]);
  if (!u.rows[0]) throw new Error('user not found in auth.users — invite them in Supabase first');
  const ws = await c.query<{ id: string }>('select id from workspaces order by created_at limit 1');
  if (!ws.rows[0]) throw new Error('no workspace — run create-workspace first');
  if (cmd === 'add') {
    if (!['owner', 'member'].includes(values.role!)) throw new Error('role must be owner|member');
    await c.query(`insert into memberships (user_id, workspace_id, role) values ($1, $2, $3)
                   on conflict (user_id, workspace_id) do update set active = true, role = excluded.role`, [u.rows[0].id, ws.rows[0].id, values.role]);
    console.log('member added');
  } else if (cmd === 'remove') {
    await c.query('update memberships set active = false where user_id = $1', [u.rows[0].id]);
    console.log('member deactivated');
  } else throw new Error(`unknown command ${cmd}`);
});
await closePool();
