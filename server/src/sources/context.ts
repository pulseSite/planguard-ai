// "What else applies here": other public layers on the Planning Administration's map service (same server and
// licence as XPLAN). Each layer is asked one spatial question about the plan's boundary (EPSG:2039, metres).
// The answer is a statement about the map, never a finding of harm: "חל בתחום התוכנית" or "בטווח 100 מ׳".
import { SourceUnavailableError, type FetchLike } from './xplan.ts';

export const CONTEXT_BASE = 'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic';

export interface ContextLayer {
  key: string;
  label: string;          // plain Hebrew, shown on screen
  service: string;        // MapServer name under PlanningPublic
  layer: number;
  /** Metres around the boundary; 0 = intersects the plan's own boundary. */
  distance: number;
  /** Fields that name a feature (joined with " · "). Empty = count only. */
  nameFields: string[];
  note?: string;          // what the layer is, in one plain line
}

export const CONTEXT_LAYERS: ContextLayer[] = [
  { key: 'conservation', label: 'שימור ועתיקות שסומנו בתוכניות', service: 'Shimour', layer: 2, distance: 0, nameFields: ['mavat_name', 'pl_number'],
    note: 'סימוני שימור, אתרי עתיקות ומבנים לשימור מתוכניות מאושרות' },
  { key: 'national_infrastructure', label: 'תוכניות לתשתיות לאומיות (ות"ל)', service: 'ttl_all_blue_lines', layer: 0, distance: 0, nameFields: ['name', 'status'],
    note: 'גבולות תוכניות של הוועדה לתשתיות לאומיות' },
  { key: 'national_housing', label: 'מתחמים מוכרזים לדיור (ותמ"ל)', service: 'vatmal_mitchamim_muchrazim', layer: 0, distance: 0, nameFields: ['mitham', 'yeshuv', 'tamal_numb'],
    note: 'מתחמים שהוכרזו לתכנון בוועדה הארצית למתחמים מועדפים לדיור' },
  { key: 'tama35_texture', label: 'מרקם בתוכנית המתאר הארצית (תמ"א 35)', service: 'Tama_35_1', layer: 23, distance: 0, nameFields: ['TYPENAME'],
    note: 'סוג המרקם שתמ"א 35 קובעת במקום (עירוני, כפרי, שמור ועוד)' },
  { key: 'tama35_reserves', label: 'שמורות וגנים לאומיים (תמ"א 35)', service: 'Tama_35_1', layer: 29, distance: 100, nameFields: [] },
  { key: 'tama35_forest', label: 'יער ויעור (תמ"א 35)', service: 'Tama_35_1', layer: 30, distance: 100, nameFields: ['TYPENAME'] },
  { key: 'rail', label: 'מסילות ברזל מתוכננות ומאושרות', service: 'train_compilation', layer: 0, distance: 100, nameFields: ['Tochnit_Nu', 'Status'] },
  { key: 'roads', label: 'תוכניות מפורטות לדרכים', service: 'road_compilation', layer: 3, distance: 100, nameFields: ['Road_No', 'Tochnit_Nu', 'Status'] },
  { key: 'tree_canopy', label: 'חופות עצים (מיפוי ארצי)', service: 'nationalcanopytrees', layer: 0, distance: 0, nameFields: [],
    note: 'פוליגונים של חופות עצים מהמיפוי הארצי. מצביע על עצים בשטח, לא על עצים לכריתה' },
];

export interface ContextItem {
  key: string; label: string; relation: string; count: number; names: string[]; source_url: string; note?: string;
}

/** Esri polygon JSON from a GeoJSON (Multi)Polygon in EPSG:2039. */
export function esriPolygon(g: { type: string; coordinates: any }): { rings: number[][][]; spatialReference: { wkid: number } } {
  const polys: number[][][][] = g.type === 'MultiPolygon' ? g.coordinates : [g.coordinates];
  return { rings: polys.flatMap((p) => p.map((ring) => ring.map(([x, y]) => [Math.round(x! * 10) / 10, Math.round(y! * 10) / 10]))), spatialReference: { wkid: 2039 } };
}

async function query(layer: ContextLayer, geometry: string, extra: Record<string, string>, fetchImpl: FetchLike) {
  const url = `${CONTEXT_BASE}/${layer.service}/MapServer/${layer.layer}/query`;
  const body = new URLSearchParams({
    geometry, geometryType: 'esriGeometryPolygon', inSR: '2039', spatialRel: 'esriSpatialRelIntersects', f: 'json', returnGeometry: 'false',
    ...(layer.distance ? { distance: String(layer.distance), units: 'esriSRUnit_Meter' } : {}), ...extra,
  });
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'POST', body, headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)', 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new SourceUnavailableError(`שכבה לא זמינה (${e instanceof Error ? e.name : 'network'})`);
  }
  if (!res.ok) throw new SourceUnavailableError(`HTTP ${res.status}`, res.status);
  const j = (await res.json()) as { count?: number; features?: { attributes: Record<string, unknown> }[]; error?: { message?: string } };
  if (j.error) throw new SourceUnavailableError(j.error.message ?? 'error');
  return j;
}

/**
 * Ask every context layer about one plan boundary. Layers that fail are reported, not hidden; the others still answer.
 * Requests go one after the other with a short pause (a public service).
 */
export async function fetchPlanContext(geom: { type: string; coordinates: any }, fetchImpl: FetchLike = fetch, pauseMs = 150):
  Promise<{ items: ContextItem[]; errors: { key: string; label: string; message: string }[] }> {
  const geometry = JSON.stringify(esriPolygon(geom));
  const items: ContextItem[] = [];
  const errors: { key: string; label: string; message: string }[] = [];
  for (const l of CONTEXT_LAYERS) {
    try {
      const c = await query(l, geometry, { returnCountOnly: 'true' }, fetchImpl);
      const count = Number(c.count ?? 0);
      let names: string[] = [];
      if (count > 0 && l.nameFields.length) {
        const r = await query(l, geometry, { outFields: l.nameFields.join(','), returnDistinctValues: 'true' }, fetchImpl);
        names = [...new Set((r.features ?? []).map((f) => l.nameFields.map((k) => f.attributes[k]).filter((v) => v !== null && v !== undefined && String(v).trim() !== '').map((v) => String(v).trim()).join(' · ')).filter(Boolean))].slice(0, 12);
      }
      if (count > 0) items.push({ key: l.key, label: l.label, relation: l.distance ? `בטווח ${l.distance} מ׳ מגבול התוכנית` : 'חל בתחום התוכנית', count, names,
        source_url: `${CONTEXT_BASE}/${l.service}/MapServer/${l.layer}`, note: l.note });
    } catch (e) {
      errors.push({ key: l.key, label: l.label, message: e instanceof Error ? e.message : String(e) });
    }
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return { items, errors };
}
