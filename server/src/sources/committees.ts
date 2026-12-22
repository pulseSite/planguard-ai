import { XPLAN_LAYER_URL, SourceUnavailableError, type FetchLike } from './xplan.ts';

/**
 * The list of planning areas (one per local or regional planning committee) from the national plans database:
 * grouped by area and district with a plan count. Rows under the national headquarters ("מטה") are merged into
 * the area's own district row. Public, official, read once a week.
 */
export interface PlanningArea { name: string; district: string; plans: number }

export function planningAreasUrl(): string {
  const stats = JSON.stringify([{ statisticType: 'count', onStatisticField: 'objectid', outStatisticFieldName: 'n' }]);
  return `${XPLAN_LAYER_URL}/query?where=1%3D1&groupByFieldsForStatistics=plan_area_name,district_name&outStatistics=${encodeURIComponent(stats)}&f=json`;
}

export function parsePlanningAreas(json: any): PlanningArea[] {
  if (!json || json.error || !Array.isArray(json.features)) throw new SourceUnavailableError(`planning areas: ${json?.error?.message ?? 'unexpected response'}`);
  const rows = json.features.map((f: any) => f.attributes ?? {})
    .filter((a: any) => typeof a.plan_area_name === 'string' && a.plan_area_name.trim() && typeof a.district_name === 'string')
    .map((a: any) => ({ name: a.plan_area_name.trim(), district: a.district_name.trim(), plans: Number(a.n) || 0 }));
  const byName = new Map<string, PlanningArea>();
  for (const r of rows.filter((r: PlanningArea) => r.district !== 'מטה')) {
    const prev = byName.get(r.name);
    if (!prev || r.plans > prev.plans) byName.set(r.name, prev ? { ...r, plans: r.plans + prev.plans } : r);
    else prev.plans += r.plans;
  }
  for (const r of rows.filter((r: PlanningArea) => r.district === 'מטה')) {
    const own = byName.get(r.name);
    if (own) own.plans += r.plans; else byName.set(r.name, { ...r });
  }
  // Old or merged names with a handful of plans stay listed: the screen shows them with their count.
  return [...byName.values()].sort((a, b) => a.district.localeCompare(b.district, 'he') || a.name.localeCompare(b.name, 'he'));
}

export async function fetchPlanningAreas(fetchImpl: FetchLike = fetch): Promise<PlanningArea[]> {
  let res: Response;
  try { res = await fetchImpl(planningAreasUrl(), { headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' }, signal: AbortSignal.timeout(60000) }); }
  catch (e) { throw new SourceUnavailableError(`planning areas: unreachable (${e instanceof Error ? e.message : String(e)})`); }
  if (!res.ok) throw new SourceUnavailableError(`planning areas: HTTP ${res.status}`);
  return parsePlanningAreas(await res.json());
}

/**
 * Which system each committee publishes its own notices (הקלה, שימוש חורג, deposits) through. Only what was checked
 * on the committee's public site goes here; everything else stays "unknown" and shows as not checked yet.
 * complot_folders: the folder name in the shared Complot notices (lowercase letters only) that belongs to the committee.
 */
export const COMMITTEE_SYSTEMS: Record<string, { platform: 'complot' | 'bartech' | 'own' | 'none'; site?: string; folders?: string[]; note?: string }> = {
  'אשדוד': { platform: 'complot', site: 'https://ashdod.complot.co.il/' },
  'אשקלון': { platform: 'complot', site: 'https://ashkelon.complot.co.il/' },
  'שדרות': { platform: 'complot', site: 'https://sderot.complot.co.il/' },
  'רמת גן': { platform: 'complot', folders: ['ramatgan'] },
  'גבעות אלונים': { platform: 'complot', folders: ['aloneem', 'alonim'] },
  'מבוא העמקים': { platform: 'complot', folders: ['amakim'] },
  'מעלה נפתלי': { platform: 'complot', folders: ['maalenaftali'] },
  'חבל אילות': { platform: 'complot', folders: ['heveleilot', 'eilot'] },
  'מגדל העמק': { platform: 'complot', folders: ['migdalhaemek'] },
  'חוף אשקלון': { platform: 'bartech', site: 'https://hoa.bartech-net.co.il/', note: 'האתר דורש בדיקת "אני לא רובוט", ולכן לא נקרא אוטומטית.' },
};

export const normFolder = (f: string | null | undefined) => (f ?? '').toLowerCase().replace(/[^a-z]/g, '');
