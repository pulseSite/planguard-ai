import { createHash } from 'node:crypto';
import { withService } from '../lib/db.ts';
import { arcgisDateToIsraelDate } from '../lib/time.ts';
import { tagPlans } from './lawTags.ts';
import { FEATURE_LAYERS, XPLAN_SERVICE_URL, iterateLayerPages, type FeatureLayerKind, type FetchLike } from '../sources/xplan.ts';

interface Row {
  layer: FeatureLayerKind;
  objectid: number;
  code: string | null;
  name: string | null;
  cell: string | null;
  legalArea: number | null;
  updated: string | null;
  geometry: unknown;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

/**
 * Read XPLAN's per-plan layers (land designations + the plan's marked entities) for the relevant plans in our table
 * and store them per plan. Plans are queried by number in small chunks (whole-layer reads are far too large).
 * A plan is (re)read when it was never checked or its source changed since `since`. Rows are replaced only when the
 * layer content changed (hash).
 */
export async function syncPlanFeatures(opts: { since: string; relevantFrom?: string; fetchImpl?: FetchLike; log?: (m: string) => void; retryBackoffMs?: number; chunk?: number; limit?: number }): Promise<{ plans: number; replaced: number; features: number }> {
  const log = opts.log ?? (() => {});
  const targets = await withService((c) => c.query<{ plan_number: string }>(
    `select plan_number from plans where source_id = 'xplan'
       and ($1::date is null or (last_publication_date >= $1::date or ((status like '%77/78%' or status = 'במילוי תנאים להפקדה') and source_updated_at >= $1::date)))
       and (features_checked_at is null or source_updated_at >= $2::date)
     order by last_publication_date desc nulls last limit $3`,
    [opts.relevantFrom ?? null, opts.since, opts.limit ?? 5000]));
  const numbers = targets.rows.map((r) => r.plan_number);
  log(`features: ${numbers.length} plans to read`);
  const chunk = opts.chunk ?? 20;
  let replaced = 0, features = 0, seen = 0;
  for (let i = 0; i < numbers.length; i += chunk) {
    const part = numbers.slice(i, i + chunk);
    const byPlan = new Map<string, Row[]>(part.map((n) => [n, []]));
    try {
      for (const layer of FEATURE_LAYERS) {
        for await (const page of iterateLayerPages(layer.id, { planNumbers: part, retryBackoffMs: opts.retryBackoffMs }, opts.fetchImpl)) {
          for (const f of page.features) {
            const a = f.properties as Record<string, unknown>;
            const plan = str(a.pl_number);
            if (!plan || !f.geometry || !byPlan.has(plan)) continue;
            byPlan.get(plan)!.push({
              layer: layer.kind, objectid: Number(a.objectid), code: str(a.mavat_code), name: str(a.mavat_name),
              cell: str(a.num), legalArea: num(a.legal_area), updated: arcgisDateToIsraelDate(num(a.last_update_date)), geometry: f.geometry,
            });
          }
          await new Promise((r) => setTimeout(r, 200)); // be polite to the public service
        }
      }
    } catch (e) {
      log(`features: chunk ${i / chunk} failed: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const r = await storeFeatures(byPlan, opts.relevantFrom, log);
    replaced += r.replaced; features += r.features; seen += part.length;
    if ((i / chunk) % 5 === 0) log(`features: ${seen}/${numbers.length} plans, ${replaced} updated`);
  }
  log(`features: ${seen} plans read, ${replaced} updated, ${features} features stored`);
  await tagPlans({ log }); // land uses are part of what points at a section
  return { plans: seen, replaced, features };
}

async function storeFeatures(byPlan: Map<string, Row[]>, relevantFrom: string | undefined, log: (m: string) => void) {
  let replaced = 0, features = 0;
  for (const [planNumber, rows] of byPlan) {
    rows.sort((x, y) => x.layer.localeCompare(y.layer) || x.objectid - y.objectid);
    const hash = createHash('sha256').update(JSON.stringify(rows.map((r) => [r.layer, r.objectid, r.code, r.name, r.cell, r.legalArea, r.geometry]))).digest('hex');
    const did = await withService(async (c) => {
      const p = await c.query<{ id: number; features_hash: string | null }>(
        `select id, features_hash from plans where source_id = 'xplan' and plan_number = $1
           and ($2::date is null or (last_publication_date >= $2::date or ((status like '%77/78%' or status = 'במילוי תנאים להפקדה') and source_updated_at >= $2::date))) for update`, [planNumber, relevantFrom ?? null]);
      const plan = p.rows[0];
      if (!plan) return false;
      if (plan.features_hash === hash) {
        await c.query('update plans set features_checked_at = now() where id = $1', [plan.id]);
        return false;
      }
      await c.query('delete from plan_features where plan_id = $1', [plan.id]);
      for (const layer of FEATURE_LAYERS) {
        const part = rows.filter((r) => r.layer === layer.kind);
        if (!part.length) continue;
        await c.query(
          `insert into plan_features (plan_id, layer, source_objectid, mavat_code, mavat_name, cell_num, legal_area_dunam,
                                      geom_itm, geom, computed_area_m2, source_layer_url, source_updated_at)
           select $1, $2, (x->>'objectid')::bigint, x->>'code', x->>'name', x->>'cell', (x->>'legalArea')::numeric,
                  g.itm, st_transform(g.itm, 4326), case when st_dimension(g.itm) = 2 then st_area(g.itm) end, $3, (x->>'updated')::date
             from jsonb_array_elements($4::jsonb) x,
                  lateral (select st_setsrid(st_makevalid(st_setsrid(st_geomfromgeojson(x->>'geometry'), 2039)), 2039) as itm) g
           on conflict (plan_id, layer, source_objectid) do nothing`,
          [plan.id, layer.kind, `${XPLAN_SERVICE_URL}/${layer.id}`,
           JSON.stringify(part.map((r) => ({ ...r, geometry: JSON.stringify(r.geometry) })))],
        );
      }
      await c.query('update plans set features_hash = $2, features_checked_at = now() where id = $1', [plan.id, hash]);
      return true;
    }).catch((e) => { log(`features: ${planNumber} failed: ${e instanceof Error ? e.message : String(e)}`); return false; });
    if (did) { replaced++; features += rows.length; }
  }
  return { replaced, features };
}
