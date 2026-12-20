// XPLAN source adapter — official ArcGIS REST service of the Israel Planning Administration.
// Layer 1 "קוים כחולים-תכניות מקוונות": plan boundaries + status + quantities.
// Licence: CC-BY (data.gov.il dataset "xplan"). Native CRS: EPSG:2039 (Israeli TM Grid).

export const XPLAN_LAYER_URL =
  'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer/1';

export const XPLAN_FIELDS = [
  'objectid', 'mp_id', 'pl_id', 'pl_number', 'pl_name', 'district_name', 'plan_county_name',
  'jurstiction_area_name', 'ja_concat', 'plan_area_name', 'station_desc', 'internet_short_status',
  'entity_subtype_desc', 'pl_by_auth_of', 'pl_url', 'pl_objectives', 'pl_area_dunam', 'pl_landuse_string',
  'last_update_date', 'receiving_date', 'date_saf', 'depositing_date', 'pl_date_advertise', 'pl_date_8',
  'pl_rejection_date', 'pl_last_deposit_date', 'pl_date7', 'on_hold_date', 'open_date',
  'pl_order_print_version', 'pl_tasrit_prn_version',
  'pq_authorised_quantity_120', 'quantity_delta_120', 'quantity_delta_125', 'quantity_delta_60',
  'quantity_delta_75', 'quantity_delta_80', 'quantity_delta_105', 'quantity_delta_110',
  'pq_authorised_quantity_105', 'pq_authorised_quantity_110', 'pq_detailed_plan_105',
  'pq_detailed_plan_110', 'pq_detailed_plan_80', 'pq_implementation_105',
] as const;

export type XplanAttributes = Partial<Record<(typeof XPLAN_FIELDS)[number], string | number | null>>;

export interface XplanFeature {
  type: 'Feature';
  properties: XplanAttributes;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown } | null;
}

export interface XplanPage {
  features: XplanFeature[];
  exceededTransferLimit: boolean;
  requestUrl: string;
}

export class SourceUnavailableError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'SourceUnavailableError';
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const PAGE_SIZE = 500; // service maxRecordCount is 1000; smaller pages keep responses fast.

/** Build the query URL for one page of plans updated on/after `sinceDate` (YYYY-MM-DD). */
export function buildQueryUrl(opts: { sinceDate?: string; where?: string; offset: number; pageSize?: number }): string {
  const where = opts.where ?? (opts.sinceDate ? `last_update_date >= DATE '${opts.sinceDate}'` : '1=1');
  if (opts.sinceDate && !/^\d{4}-\d{2}-\d{2}$/.test(opts.sinceDate)) throw new Error('bad sinceDate');
  const p = new URLSearchParams({
    where,
    outFields: XPLAN_FIELDS.join(','),
    returnGeometry: 'true',
    outSR: '2039',
    geometryPrecision: '2',
    orderByFields: 'pl_number ASC,objectid ASC',
    resultOffset: String(opts.offset),
    resultRecordCount: String(opts.pageSize ?? PAGE_SIZE),
    f: 'geojson',
  });
  return `${XPLAN_LAYER_URL}/query?${p.toString()}`;
}

export async function fetchPage(
  url: string,
  fetchImpl: FetchLike = fetch,
  { retries = 3, backoffMs = 2000 }: { retries?: number; backoffMs?: number } = {},
): Promise<XplanPage> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' },
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new SourceUnavailableError(`XPLAN HTTP ${res.status}`, res.status);
      const body = (await res.json()) as {
        features?: XplanFeature[];
        exceededTransferLimit?: boolean;
        properties?: { exceededTransferLimit?: boolean };
        error?: { message?: string };
        status?: string;
        messages?: string[];
      };
      if (body.error || body.status === 'error') {
        throw new SourceUnavailableError(`XPLAN error: ${body.error?.message ?? body.messages?.join('; ') ?? 'unknown'}`);
      }
      if (!Array.isArray(body.features)) throw new SourceUnavailableError('XPLAN: response has no features array');
      return {
        features: body.features,
        exceededTransferLimit: Boolean(body.exceededTransferLimit ?? body.properties?.exceededTransferLimit),
        requestUrl: url,
      };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, backoffMs * 2 ** attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new SourceUnavailableError(String(lastErr));
}

/** Iterate every page for a query. The service's own paging flag decides when to stop. */
export async function* iteratePages(
  opts: { sinceDate?: string; where?: string; pageSize?: number; retryBackoffMs?: number },
  fetchImpl: FetchLike = fetch,
): AsyncGenerator<XplanPage> {
  const pageSize = opts.pageSize ?? PAGE_SIZE;
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(buildQueryUrl({ ...opts, offset, pageSize }), fetchImpl, { backoffMs: opts.retryBackoffMs ?? 2000 });
    yield page;
    if (page.features.length === 0) return;
    if (!page.exceededTransferLimit && page.features.length < pageSize) return;
  }
}

// ── Per-plan layers: what each plan itself marks (land designations and entities) ──
export const XPLAN_SERVICE_URL = 'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer';
export const FEATURE_LAYERS = [
  { id: 4, kind: 'landuse' },
  { id: 3, kind: 'entity_polygon' },
  { id: 2, kind: 'entity_line' },
  { id: 0, kind: 'entity_point' },
] as const;
export type FeatureLayerKind = (typeof FEATURE_LAYERS)[number]['kind'];
const FEATURE_FIELDS = ['objectid', 'pl_number', 'mavat_code', 'mavat_name', 'last_update_date'];
const DRAFTING_NOISE = ['מידות - קו', 'קווי עזר', 'בלוק מידות - מספר', 'בלוק מספר מתחם', 'בלוק שם מקום', 'בלוק מספר תכנית מאושרת'];
const LANDUSE_EXTRA_FIELDS = ['num', 'legal_area']; // only layer 4 has them

/** One page of a per-plan layer, either for plans updated since a date or for an explicit plan list. */
export function buildLayerQueryUrl(layerId: number, opts: { sinceDate?: string; planNumbers?: string[]; offset: number; pageSize?: number }): string {
  if (opts.sinceDate && !/^\d{4}-\d{2}-\d{2}$/.test(opts.sinceDate)) throw new Error('bad sinceDate');
  const safe = (opts.planNumbers ?? []).filter((n) => /^[\w\-/.א-ת]+$/.test(n));
  const base = safe.length
    ? `pl_number in (${safe.map((n) => `'${n}'`).join(',')})`
    : opts.sinceDate ? `last_update_date >= DATE '${opts.sinceDate}'` : '1=0';
  // Drafting annotations (dimension lines/numbers, labels) carry no planning meaning: leave them out.
  const where = layerId === 4 ? base : `${base} and (mavat_name is null or mavat_name not in (${DRAFTING_NOISE.map((n) => `'${n}'`).join(',')}))`;
  const p = new URLSearchParams({
    where,
    outFields: (layerId === 4 ? [...FEATURE_FIELDS, ...LANDUSE_EXTRA_FIELDS] : FEATURE_FIELDS).join(','),
    returnGeometry: 'true',
    outSR: '2039',
    geometryPrecision: '2',
    orderByFields: 'objectid ASC',
    resultOffset: String(opts.offset),
    resultRecordCount: String(opts.pageSize ?? PAGE_SIZE),
    f: 'geojson',
  });
  return `${XPLAN_SERVICE_URL}/${layerId}/query?${p.toString()}`;
}

export async function* iterateLayerPages(
  layerId: number,
  opts: { sinceDate?: string; planNumbers?: string[]; pageSize?: number; retryBackoffMs?: number },
  fetchImpl: FetchLike = fetch,
): AsyncGenerator<XplanPage> {
  const pageSize = opts.pageSize ?? PAGE_SIZE;
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(buildLayerQueryUrl(layerId, { ...opts, offset, pageSize }), fetchImpl, { backoffMs: opts.retryBackoffMs ?? 2000 });
    yield page;
    if (page.features.length === 0) return;
    if (!page.exceededTransferLimit && page.features.length < pageSize) return;
  }
}
