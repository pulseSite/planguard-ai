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
const BARTECH_NOTE = 'האתר (מערכת בר טכנולוגיות) דורש בדיקת "אני לא רובוט", ולכן לא נקרא אוטומטית.';

export const COMMITTEE_SYSTEMS: Record<string, { platform: 'complot' | 'bartech' | 'own' | 'none'; site?: string; folders?: string[]; note?: string }> = {
  // Complot (checked on each committee's site): read through the shared notices endpoint once its site id is found.
  'אשדוד': { platform: 'complot', site: 'https://ashdod.complot.co.il/', folders: ['ashdod'] },
  'אשקלון': { platform: 'complot', site: 'https://ashkelon.complot.co.il/', folders: ['ashkelon'] },
  'שדרות': { platform: 'complot', site: 'https://sderot.complot.co.il/', folders: ['sderot'] },
  'רמת גן': { platform: 'complot', folders: ['ramatgan'] },
  'גבעות אלונים': { platform: 'complot', site: 'https://aloneem.complot.co.il/', folders: ['aloneem', 'alonim'] },
  'מבוא העמקים': { platform: 'complot', folders: ['amakim'] },
  'מעלה נפתלי': { platform: 'complot', site: 'https://mnf-temp.complot.co.il/', folders: ['maalenaftali', 'mnf', 'mnftemp'] },
  'חבל אילות': { platform: 'complot', site: 'https://eilot.complot.co.il/', folders: ['eilot', 'heveleilot'] },
  'מגדל העמק': { platform: 'complot', site: 'https://migdal-haemeq.complot.co.il/', folders: ['migdalhaemek', 'migdalhaemeq'] },
  'כפר יונה': { platform: 'complot', site: 'https://kfar-yona.complot.co.il/', folders: ['kfaryona'] },
  'שדות דן': { platform: 'complot', site: 'https://sdan.complot.co.il/', folders: ['sdan'] },
  'מודיעין': { platform: 'complot', site: 'https://modiin.complot.co.il/', folders: ['modiin'] },
  'הגלבוע': { platform: 'complot', site: 'https://hagilboa.complot.co.il/', folders: ['gilboa', 'hagilboa'] },
  'חיפה': { platform: 'complot', site: 'https://haifa.complot.co.il/', folders: ['haifa'] },
  'באר שבע': { platform: 'complot', site: 'https://br7.complot.co.il/', folders: ['beersheva', 'br'] },
  'אילת': { platform: 'complot', site: 'https://eilat.complot.co.il/', folders: ['eilat'] },
  'רחובות': { platform: 'complot', site: 'https://rechovot.complot.co.il/', folders: ['rechovot', 'rehovot'] },
  'מנשה אלונה': { platform: 'complot', site: 'https://menashealona.complot.co.il/', folders: ['menashealona'] },
  'רכס הכרמל': { platform: 'complot', site: 'https://rechescarmel.complot.co.il/', folders: ['rechescarmel'] },
  'שפלת הגליל': { platform: 'complot', site: 'https://shfelat-hagalil.complot.co.il/', folders: ['shfelathagalil'] },
  'בת ים': { platform: 'complot', site: 'https://batyam.complot.co.il/', folders: ['batyam'] },
  'צפת': { platform: 'complot', site: 'https://zefat.complot.co.il/', folders: ['safed', 'zefat'] },
  'אור יהודה': { platform: 'complot', site: 'https://oryehuda.complot.co.il/', folders: ['oryehuda'] },
  'רמת השרון': { platform: 'complot', site: 'https://ramathasharon.complot.co.il/', folders: ['ramathasharon'] },
  'יבנה': { platform: 'complot', site: 'https://yavne.complot.co.il/', folders: ['yavne'] },
  'טייבה': { platform: 'complot', site: 'https://taibeh.complot.co.il/', folders: ['taibe', 'taibeh'] },
  'טבריה': { platform: 'complot', site: 'https://tiberias.complot.co.il/', folders: ['tiberias'] },
  'מזרח השרון': { platform: 'complot', site: 'https://mz-hasharon.complot.co.il/', folders: ['mzhasharon'] },
  'קרית גת': { platform: 'complot', site: 'https://qiryat-gat.complot.co.il/', folders: ['kiryatgat', 'qiryatgat'] },
  // Bartech: the notices pages need a "not a robot" check, so they are not read automatically.
  'זבולון': { platform: 'bartech', site: 'https://zvulun.bartech-net.co.il/', note: BARTECH_NOTE },
  'גבעת שמואל': { platform: 'bartech', site: 'https://gsm.bartech-net.co.il/', note: BARTECH_NOTE },
  'ראש העין': { platform: 'bartech', site: 'https://rin.bartech-net.co.il/', note: BARTECH_NOTE },
  'קרית שמונה': { platform: 'bartech', site: 'https://k-shmona.bartech-net.co.il/', note: BARTECH_NOTE },
  'שהם': { platform: 'bartech', site: 'https://shm.bartech-net.co.il/', note: BARTECH_NOTE },
  'חדרה': { platform: 'bartech', site: 'https://hadera.bartech-net.co.il/', note: BARTECH_NOTE },
  'לוד': { platform: 'bartech', site: 'https://lod.bartech-net.co.il/', note: BARTECH_NOTE },
  'גן יבנה': { platform: 'bartech', site: 'https://g-yavne.bartech-net.co.il/', note: BARTECH_NOTE },
  'אצבע הגליל': { platform: 'bartech', site: 'https://e-galil.bartech-net.co.il/', note: BARTECH_NOTE },
  'דרום השרון': { platform: 'bartech', site: 'https://drs.bartech-net.co.il/', note: BARTECH_NOTE },
  'שורקות': { platform: 'bartech', site: 'https://srk.bartech-net.co.il/', note: BARTECH_NOTE },
  'חבל אשר': { platform: 'bartech', site: 'https://mta.bartech-net.co.il/', note: BARTECH_NOTE },
  'נגב מזרחי': { platform: 'bartech', site: 'https://nmz.bartech-net.co.il/', note: BARTECH_NOTE },
  'חוף אשקלון': { platform: 'bartech', site: 'https://hoa.bartech-net.co.il/', note: BARTECH_NOTE },
  'כרמיאל': { platform: 'bartech', site: 'https://crm.bartech-net.co.il/', note: BARTECH_NOTE },
  'מצפה רמון': { platform: 'bartech', site: 'https://mizpe.bartech-net.co.il/', note: BARTECH_NOTE },
  'נתיבות': { platform: 'bartech', site: 'https://netivot.bartech-net.co.il/', note: BARTECH_NOTE },
  'נס ציונה': { platform: 'bartech', site: 'https://nes.bartech-net.co.il/', note: BARTECH_NOTE },
};

export const normFolder = (f: string | null | undefined) => (f ?? '').toLowerCase().replace(/[^a-z]/g, '');
