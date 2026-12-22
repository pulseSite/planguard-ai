import { withService } from '../lib/db.ts';
import { fetchPlanningAreas, planningAreasUrl, COMMITTEE_SYSTEMS } from '../sources/committees.ts';
import type { FetchLike } from '../sources/xplan.ts';

/** Refresh the committee list from the national database (weekly) and apply the known publishing systems. */
export async function syncPlanningCommittees(opts: { force?: boolean; fetchImpl?: FetchLike; log?: (m: string) => void } = {}): Promise<{ stored: number; skipped?: boolean }> {
  const log = opts.log ?? (() => {});
  const fresh = await withService(async (c) => (await c.query<{ fresh: boolean }>(
    "select coalesce(max(captured_at) > now() - interval '6 days', false) as fresh from planning_committees")).rows[0]!.fresh);
  if (fresh && !opts.force) { await applySystems(); return { stored: 0, skipped: true }; }
  try {
    const areas = await fetchPlanningAreas(opts.fetchImpl);
    await withService((c) => c.query(
      `insert into planning_committees (name, district, xplan_plans, source_url, captured_at)
       select x.name, x.district, x.plans, $2, now() from jsonb_to_recordset($1::jsonb) as x(name text, district text, plans int)
       on conflict (name, district) do update set xplan_plans = excluded.xplan_plans, source_url = excluded.source_url, captured_at = now()`,
      [JSON.stringify(areas), planningAreasUrl()]));
    await applySystems();
    log(`committees: ${areas.length} planning committees listed`);
    return { stored: areas.length };
  } catch (e) {
    log(`committees: list not refreshed: ${e instanceof Error ? e.message : String(e)}`);
    return { stored: 0 };
  }
}

async function applySystems() {
  await withService((c) => c.query(
    `update planning_committees p set platform = x.platform, site_url = x.site, platform_note = x.note, complot_folders = coalesce(x.folders, '{}')
       from jsonb_to_recordset($1::jsonb) as x(name text, platform text, site text, note text, folders text[]) where p.name = x.name`,
    [JSON.stringify(Object.entries(COMMITTEE_SYSTEMS).map(([name, v]) => ({ name, platform: v.platform, site: v.site ?? null, note: v.note ?? null, folders: v.folders ?? null })))]));
}
