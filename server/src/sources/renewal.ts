// Declared urban renewal complexes: Ministry of Construction and Housing, open table on data.gov.il (CKAN datastore).
// A declared complex is an early sign that a renewal plan is on its way (or already exists) for that area.
import { SourceUnavailableError, type FetchLike } from './xplan.ts';

export const RENEWAL_RESOURCE_ID = 'f65a0daf-f737-49c5-9424-d378d52104f5';
export const RENEWAL_DATASET_URL = 'https://data.gov.il/dataset/urban_renewal';
export const renewalApiUrl = (offset: number, limit = 500) =>
  `https://data.gov.il/api/3/action/datastore_search?resource_id=${RENEWAL_RESOURCE_ID}&limit=${limit}&offset=${offset}`;

export interface RenewalComplex {
  complex_no: number; city: string | null; city_code: number | null; name: string | null;
  units_existing: number | null; units_added: number | null; units_proposed: number | null;
  declared_on: string | null; plan_number: string | null; plan_url: string | null; map_url: string | null;
  track: string | null; status: string | null; in_execution: boolean | null;
}

const clean = (v: unknown) => {
  if (v === null || v === undefined) return null;
  // Some rows carry several values glued with ";" and padding; keep the last meaningful part.
  const parts = String(v).replace(/\u00a0/g, ' ').split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1]! : null;
};
const int = (v: unknown) => { const n = Number(clean(v)); return Number.isFinite(n) && clean(v) !== null ? Math.round(n) : null; };
const https = (v: unknown) => { const s = clean(v); return s && /^https:\/\/[\w.-]+\.gov\.il\//.test(s) ? s : null; };
const date = (v: unknown) => { const m = clean(v)?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null; };

export function parseRenewalRecord(r: Record<string, unknown>): RenewalComplex | null {
  const no = int(r.MisparMitham);
  if (!no) return null;
  const exec = clean(r.Bebitzua);
  return {
    complex_no: no, city: clean(r.Yeshuv), city_code: int(r.SemelYeshuv), name: clean(r.ShemMitcham),
    units_existing: int(r.YachadKayam), units_added: int(r.YachadTosafti), units_proposed: int(r.YachadMutza),
    declared_on: date(r.TaarichHachraza), plan_number: clean(r.MisparTochnit), plan_url: https(r.KishurLatar), map_url: https(r.KishurLaMapa),
    track: clean(r.Maslul), status: clean(r.Status), in_execution: exec === 'כן' ? true : exec === 'לא' ? false : null,
  };
}

/** Read the whole table (about a thousand rows), page by page. */
export async function fetchRenewalComplexes(fetchImpl: FetchLike = fetch): Promise<RenewalComplex[]> {
  const out: RenewalComplex[] = [];
  for (let offset = 0; offset < 20000; offset += 500) {
    let res: Response;
    try {
      res = await fetchImpl(renewalApiUrl(offset), { headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' }, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw new SourceUnavailableError(`data.gov.il: unreachable (${e instanceof Error ? e.name : 'network'})`);
    }
    if (!res.ok) throw new SourceUnavailableError(`data.gov.il: HTTP ${res.status}`, res.status);
    const j = (await res.json()) as { success?: boolean; result?: { records?: Record<string, unknown>[]; total?: number } };
    if (!j.success || !Array.isArray(j.result?.records)) throw new SourceUnavailableError('data.gov.il: unexpected answer');
    for (const r of j.result!.records!) { const x = parseRenewalRecord(r); if (x) out.push(x); }
    if (j.result!.records!.length < 500 || out.length >= (j.result!.total ?? 0)) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return out;
}

/** Statuses that mean no approved plan yet: the complex is "expected", a plan may come. */
export const isUpcomingRenewal = (status: string | null) => !!status && /תכנון ראשוני|תכנון סטטוטורי/.test(status);
