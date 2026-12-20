import { createHash } from 'node:crypto';
import type { XplanAttributes, XplanFeature } from '../sources/xplan.ts';
import { arcgisDateToIsraelDate } from '../lib/time.ts';

/** Canonical, source-neutral representation of one plan record. */
export interface CanonicalPlan {
  plan_number: string;
  external_id: string | null;
  name: string | null;
  district: string | null;
  municipality: string | null;
  committee: string | null;
  status: string | null;
  stage: string | null;
  authority_level: string | null;
  objectives: string | null;
  official_url: string | null;
  area_dunam: number | null;
  dates: {
    last_update: string | null;
    received: string | null;
    threshold: string | null;
    deposit_discussion: string | null;
    newspaper_publication: string | null;
    gazette_publication: string | null;
    objection_deadline: string | null;
    last_deposit: string | null;
    approval_discussion: string | null;
  };
  /** Quantity fields straight from the source; keys are source field names. */
  quantities: Record<string, number>;
  versions: { instructions: number | null; tasrit: number | null; edition: number | null };
  geometry_hash: string | null;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const date = (v: unknown) => arcgisDateToIsraelDate(num(v));

export const QUANTITY_FIELDS: Record<string, { label: string; unit: string; state: 'approved' | 'proposed' | 'delta' }> = {
  pq_authorised_quantity_120: { label: 'מגורים — מאושר', unit: 'יח"ד', state: 'approved' },
  quantity_delta_120: { label: 'שינוי ביחידות דיור', unit: 'יח"ד', state: 'delta' },
  quantity_delta_125: { label: 'שינוי בשטח דיור', unit: 'מ"ר', state: 'delta' },
  quantity_delta_60: { label: 'שינוי בשטח תעסוקה', unit: 'מ"ר', state: 'delta' },
  quantity_delta_75: { label: 'שינוי בשטח מסחר', unit: 'מ"ר', state: 'delta' },
  quantity_delta_80: { label: 'שינוי בשטח מבני ציבור', unit: 'מ"ר', state: 'delta' },
  quantity_delta_105: { label: 'שינוי בשטח מלונאות', unit: 'מ"ר', state: 'delta' },
  quantity_delta_110: { label: 'שינוי ביח\' דיור מיוחד', unit: 'יח\'', state: 'delta' },
  pq_authorised_quantity_105: { label: 'חדרי מלון — מאושר', unit: 'מ"ר', state: 'approved' },
  pq_authorised_quantity_110: { label: 'דיור מיוחד — מאושר', unit: 'מ"ר', state: 'approved' },
  pq_detailed_plan_105: { label: 'מלון תיירות — מוצע', unit: 'חדרים', state: 'proposed' },
  pq_detailed_plan_110: { label: 'דיור מיוחד — מוצע', unit: 'יח"ד', state: 'proposed' },
  pq_detailed_plan_80: { label: 'מבני ציבור — מוצע', unit: 'מ"ר', state: 'proposed' },
  pq_implementation_105: { label: 'תיירות למימוש', unit: 'מ"ר', state: 'proposed' },
};

export function geometryHash(g: XplanFeature['geometry'] | XplanFeature['geometry'][]): string | null {
  if (!g || (Array.isArray(g) && g.every((x) => !x))) return null;
  return createHash('sha256').update(JSON.stringify(g)).digest('hex').slice(0, 32);
}

export function canonicalize(a: XplanAttributes, geomHash: string | null): CanonicalPlan {
  const plan_number = str(a.pl_number);
  if (!plan_number) throw new Error('record without pl_number');
  const quantities: Record<string, number> = {};
  for (const k of Object.keys(QUANTITY_FIELDS)) {
    const v = num(a[k as keyof XplanAttributes]);
    if (v !== null && v !== 0) quantities[k] = v;
  }
  const url = str(a.pl_url);
  return {
    plan_number,
    external_id: num(a.mp_id) !== null ? String(num(a.mp_id)) : null,
    name: str(a.pl_name),
    district: str(a.district_name),
    municipality: str(a.plan_county_name) ?? str(a.jurstiction_area_name),
    committee: str(a.ja_concat) ?? str(a.plan_area_name),
    status: str(a.station_desc),
    stage: str(a.internet_short_status),
    authority_level: str(a.entity_subtype_desc),
    objectives: str(a.pl_objectives),
    official_url: url && url.startsWith('https://') ? url : url ? url.replace(/^http:\/\//, 'https://') : null,
    area_dunam: num(a.pl_area_dunam),
    dates: {
      last_update: date(a.last_update_date),
      received: date(a.receiving_date),
      threshold: date(a.date_saf),
      deposit_discussion: date(a.depositing_date),
      newspaper_publication: date(a.pl_date_advertise),
      gazette_publication: date(a.pl_date_8),
      objection_deadline: date(a.pl_rejection_date),
      last_deposit: date(a.pl_last_deposit_date),
      approval_discussion: date(a.pl_date7),
    },
    quantities,
    versions: {
      instructions: num(a.pl_order_print_version),
      tasrit: num(a.pl_tasrit_prn_version),
      edition: num(a.pl_id),
    },
    geometry_hash: geomHash,
  };
}

/** Stable JSON (sorted keys) so the same content always hashes the same. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
}

/** Content hash. `last_update` is excluded: a touch without a content change is not a new version. */
export function canonicalHash(p: CanonicalPlan): string {
  const { dates, ...rest } = p;
  const { last_update: _ignored, ...meaningfulDates } = dates;
  return createHash('sha256').update(stableStringify({ ...rest, dates: meaningfulDates })).digest('hex');
}

/**
 * XPLAN can return one plan as several features (multi-part geometry). Group by
 * plan number: attributes from the most recently updated record, all geometries kept.
 */
export function groupFeatures(features: XplanFeature[]): Map<string, { attrs: XplanAttributes; geometries: NonNullable<XplanFeature['geometry']>[] }> {
  const out = new Map<string, { attrs: XplanAttributes; geometries: NonNullable<XplanFeature['geometry']>[] }>();
  for (const f of features) {
    const key = str(f.properties.pl_number);
    if (!key) continue;
    const cur = out.get(key);
    if (!cur) {
      out.set(key, { attrs: f.properties, geometries: f.geometry ? [f.geometry] : [] });
      continue;
    }
    if (f.geometry) cur.geometries.push(f.geometry);
    if ((num(f.properties.last_update_date) ?? 0) > (num(cur.attrs.last_update_date) ?? 0)) cur.attrs = f.properties;
  }
  return out;
}
