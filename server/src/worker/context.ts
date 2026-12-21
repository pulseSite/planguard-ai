import { withService } from '../lib/db.ts';
import { CONTEXT_LAYERS, fetchPlanContext, type ContextItem } from '../sources/context.ts';
import type { FetchLike } from '../sources/xplan.ts';

const MAX_AGE_DAYS = 14;

export interface PlanContext { checked_at: string; items: ContextItem[]; errors: { key: string; label: string; message: string }[]; fresh: boolean }

/**
 * "What else applies here" for one plan: the cached answer when it is recent and the boundary did not change,
 * otherwise a new read of the public layers. A plan without a boundary has no answer (null).
 */
export async function getPlanContext(planId: number, opts: { force?: boolean; fetchImpl?: FetchLike } = {}): Promise<PlanContext | null> {
  const row = await withService(async (c) => (await c.query<{ gj: any; ghash: string | null; cached: any }>(
    `select st_asgeojson(st_simplifypreservetopology(p.geom_itm, 2), 1)::json as gj, md5(st_asbinary(p.geom_itm)) as ghash,
            (select row_to_json(x) from plan_context x where x.plan_id = p.id) as cached
       from plans p where p.id = $1`, [planId])).rows[0]);
  if (!row?.gj) return null;
  const cached = row.cached;
  const age = cached ? (Date.now() - Date.parse(cached.checked_at)) / 864e5 : Infinity;
  if (cached && !opts.force && cached.geometry_hash === row.ghash && age < MAX_AGE_DAYS && !(cached.errors?.length && age > 1 / 24)) {
    return { checked_at: cached.checked_at, items: cached.items, errors: cached.errors, fresh: false };
  }
  const r = await fetchPlanContext(row.gj, opts.fetchImpl);
  // All layers failed: keep the older answer if there is one, and report the failure.
  if (!r.items.length && r.errors.length === CONTEXT_LAYERS.length && cached) return { checked_at: cached.checked_at, items: cached.items, errors: r.errors, fresh: false };
  const saved = await withService(async (c) => (await c.query<{ checked_at: string }>(
    `insert into plan_context (plan_id, geometry_hash, checked_at, items, errors) values ($1, $2, now(), $3, $4)
     on conflict (plan_id) do update set geometry_hash = excluded.geometry_hash, checked_at = now(), items = excluded.items, errors = excluded.errors
     returning checked_at`, [planId, row.ghash, JSON.stringify(r.items), JSON.stringify(r.errors)])).rows[0]!);
  return { checked_at: saved.checked_at, items: r.items, errors: r.errors, fresh: true };
}
