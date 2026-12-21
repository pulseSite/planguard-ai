import { withService } from '../lib/db.ts';
import { fetchRenewalComplexes, renewalApiUrl } from '../sources/renewal.ts';
import type { FetchLike } from '../sources/xplan.ts';

export const RENEWAL_SOURCE_ID = 'renewal';

/**
 * Refresh the declared urban renewal complexes when the last good read is older than `maxAgeDays` (weekly by default).
 * A failed read keeps the previous rows and records the error on the source.
 */
export async function syncRenewal(opts: { force?: boolean; maxAgeDays?: number; fetchImpl?: FetchLike; log?: (m: string) => void } = {}): Promise<{ stored: number; skipped?: boolean }> {
  const log = opts.log ?? (() => {});
  const fresh = await withService(async (c) => (await c.query<{ fresh: boolean }>(
    `select coalesce(last_success_at > now() - make_interval(days => $2), false) as fresh from source_cursors where source_id = $1`,
    [RENEWAL_SOURCE_ID, opts.maxAgeDays ?? 6])).rows[0]?.fresh ?? false);
  if (fresh && !opts.force) return { stored: 0, skipped: true };
  await withService((c) => c.query(
    `insert into source_cursors (source_id, last_attempt_at) values ($1, now()) on conflict (source_id) do update set last_attempt_at = now()`, [RENEWAL_SOURCE_ID]));
  try {
    const rows = await fetchRenewalComplexes(opts.fetchImpl);
    await withService(async (c) => {
      await c.query(
        `insert into renewal_complexes (complex_no, city, city_code, name, units_existing, units_added, units_proposed, declared_on,
                                        plan_number, plan_url, map_url, track, status, in_execution, source_url, fetched_at)
         select x.complex_no, x.city, x.city_code, x.name, x.units_existing, x.units_added, x.units_proposed, x.declared_on,
                x.plan_number, x.plan_url, x.map_url, x.track, x.status, x.in_execution, $2, now()
           from jsonb_to_recordset($1::jsonb) as x(complex_no int, city text, city_code int, name text, units_existing int, units_added int,
                units_proposed int, declared_on date, plan_number text, plan_url text, map_url text, track text, status text, in_execution boolean)
         on conflict (complex_no) do update set city = excluded.city, city_code = excluded.city_code, name = excluded.name,
           units_existing = excluded.units_existing, units_added = excluded.units_added, units_proposed = excluded.units_proposed,
           declared_on = excluded.declared_on, plan_number = excluded.plan_number, plan_url = excluded.plan_url, map_url = excluded.map_url,
           track = excluded.track, status = excluded.status, in_execution = excluded.in_execution, source_url = excluded.source_url, fetched_at = now()`,
        [JSON.stringify(rows), renewalApiUrl(0)]);
      // Complexes no longer in the published table are removed (it is the official list).
      await c.query('delete from renewal_complexes where not is_fixture and not (complex_no = any($1::int[]))', [rows.map((r) => r.complex_no)]);
      await c.query('update source_cursors set last_success_at = now(), last_error = null, cursor_value = $2 where source_id = $1', [RENEWAL_SOURCE_ID, String(rows.length)]);
    });
    log(`renewal: ${rows.length} declared complexes stored`);
    return { stored: rows.length };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await withService((c) => c.query('update source_cursors set last_error = $2 where source_id = $1', [RENEWAL_SOURCE_ID, msg.slice(0, 300)]));
    log(`renewal: failed: ${msg}`);
    return { stored: 0 };
  }
}
