import type { FastifyRequest } from 'fastify';
import type pg from 'pg';
import { withUser } from '../lib/db.ts';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function workspaceOf(c: pg.PoolClient): Promise<string> {
  const r = await c.query<{ workspace_id: string }>(
    'select workspace_id from memberships where user_id = auth.uid() and active order by created_at limit 1');
  if (!r.rows[0]) throw new HttpError(403, 'המשתמש אינו מורשה למערכת');
  return r.rows[0].workspace_id;
}

export const asUser = <T>(req: FastifyRequest, fn: (c: pg.PoolClient) => Promise<T>) => withUser(req.user!.id, async (c) => {
  await workspaceOf(c); // every member route requires an active membership
  return fn(c);
});

