import type pg from 'pg';
import { withService } from '../lib/db.ts';
import { israelDate } from '../lib/time.ts';
import { iteratePages, type FetchLike, type XplanFeature, type XplanAttributes, SourceUnavailableError } from '../sources/xplan.ts';
import { canonicalHash, canonicalize, geometryHash, groupFeatures, QUANTITY_FIELDS, type CanonicalPlan } from './normalize.ts';
import { detectEvents } from './detect.ts';
import { tagPlans } from './lawTags.ts';
import { claimWindowStart } from '../ai/lawTopics.ts';

export type Trigger = 'schedule' | 'manual' | 'backfill' | 'test';

export interface ScanOptions {
  trigger: Trigger;
  /** Override the cursor: scan records updated on/after this Israeli date. */
  since?: string;
  /** Raw ArcGIS where clause (tests / targeted re-checks). */
  where?: string;
  pageSize?: number;
  fetchImpl?: FetchLike;
  /** Explicit run key, to resume a failed run deterministically. */
  runKey?: string;
  /** Stop after N plans (manual sampling). */
  limit?: number;
  isFixture?: boolean;
  retryBackoffMs?: number;
  log?: (msg: string) => void;
}

export interface ScanResult {
  runId: string;
  runKey: string;
  status: 'succeeded' | 'partial' | 'failed' | 'skipped';
  itemsSeen: number;
  itemsNew: number;
  itemsChanged: number;
  itemsUnchanged: number;
  eventsCreated: number;
  duplicatesSkipped: number;
  errors: { plan?: string; message: string }[];
  cursorTo: string | null;
}

const SOURCE_ID = 'xplan';
const OVERLAP_DAYS = 2;
const BASELINE_RECENT_DAYS = 14;

function addDays(d: string, n: number): string {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

/** Open (or resume) a run. A scheduled run has one key per source per Israeli day. */
async function openRun(opts: ScanOptions): Promise<{ id: string; key: string; resumed: boolean; alreadyDone: boolean; cursorFrom: string | null }> {
  const today = israelDate();
  const key = opts.runKey ?? (opts.trigger === 'schedule' ? `${SOURCE_ID}:${today}:schedule` : `${SOURCE_ID}:${today}:${opts.trigger}:${Date.now()}`);
  return withService(async (c) => {
    const cur = await c.query<{ cursor_value: string | null }>('select cursor_value from source_cursors where source_id = $1', [SOURCE_ID]);
    const cursorFrom = opts.since ?? (cur.rows[0]?.cursor_value ? addDays(cur.rows[0].cursor_value, -OVERLAP_DAYS) : addDays(today, -7));
    const existing = await c.query<{ id: string; status: string }>('select id, status from scan_runs where run_key = $1', [key]);
    const row = existing.rows[0];
    if (row) {
      if (row.status === 'succeeded') return { id: row.id, key, resumed: false, alreadyDone: true, cursorFrom };
      await c.query("update scan_runs set status = 'running', finished_at = null where id = $1", [row.id]);
      return { id: row.id, key, resumed: true, alreadyDone: false, cursorFrom };
    }
    const ins = await c.query<{ id: string }>(
      `insert into scan_runs (source_id, run_key, trigger, status, cursor_from) values ($1, $2, $3, 'running', $4) returning id`,
      [SOURCE_ID, key, opts.trigger, cursorFrom],
    );
    await c.query(
      `insert into source_cursors (source_id, last_attempt_at) values ($1, now())
       on conflict (source_id) do update set last_attempt_at = now()`, [SOURCE_ID]);
    return { id: ins.rows[0]!.id, key, resumed: false, alreadyDone: false, cursorFrom };
  });
}

interface PlanOutcome { kind: 'new' | 'changed' | 'unchanged'; eventsCreated: number; duplicates: number; lastUpdate: string | null }

async function upsertPlan(
  c: pg.PoolClient,
  runId: string,
  rawRef: string,
  attrs: XplanAttributes,
  geometries: NonNullable<XplanFeature['geometry']>[],
  opts: ScanOptions,
): Promise<PlanOutcome> {
  const canon = canonicalize(attrs, geometryHash(geometries));
  const hash = canonicalHash(canon);
  const prevRow = await c.query<{ id: string; current_hash: string; fields_json: CanonicalPlan | null }>(
    `select p.id, p.current_hash,
            (select v.fields_json from plan_versions v where v.plan_id = p.id order by v.captured_at desc, v.id desc limit 1) as fields_json
       from plans p where p.source_id = $1 and p.plan_number = $2 for update`,
    [SOURCE_ID, canon.plan_number],
  );
  const prev = prevRow.rows[0];
  const pubs = [canon.dates.newspaper_publication, canon.dates.gazette_publication].filter((d): d is string => !!d).sort();
  const lastPublication = pubs.length ? pubs[pubs.length - 1]! : null;
  if (prev && prev.current_hash === hash) {
    await c.query('update plans set last_seen_at = now(), source_updated_at = coalesce($2::date, source_updated_at), last_publication_date = $3::date where id = $1',
      [prev.id, canon.dates.last_update, lastPublication]);
    return { kind: 'unchanged', eventsCreated: 0, duplicates: 0, lastUpdate: canon.dates.last_update };
  }

  const geomJson = JSON.stringify(geometries);
  const planSql = `
    with g as (
      select case when jsonb_array_length($14::jsonb) = 0 then null else
        -- Set the SRID again on the result: some PostGIS builds (e.g. Supabase) drop it in union/extract.
        st_setsrid(st_multi(st_collectionextract(st_union(array(
          select st_makevalid(st_setsrid(st_geomfromgeojson(x::text), 2039)) from jsonb_array_elements($14::jsonb) x)), 3)), 2039)
      end as itm
    )
    insert into plans (source_id, plan_number, external_id, name, district, municipality, committee, status, stage,
                       authority_level, objectives, official_url, area_dunam, geom_itm, geom, geom_quality,
                       source_updated_at, current_hash, is_fixture)
    select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, g.itm, st_transform(g.itm, 4326),
           case when g.itm is null then 'missing' else 'source' end, $15::date, $16, $17
      from g
    on conflict (source_id, plan_number) do update set
      external_id = excluded.external_id, name = excluded.name, district = excluded.district,
      municipality = excluded.municipality, committee = excluded.committee, status = excluded.status,
      stage = excluded.stage, authority_level = excluded.authority_level, objectives = excluded.objectives,
      official_url = excluded.official_url, area_dunam = excluded.area_dunam,
      geom_itm = coalesce(excluded.geom_itm, plans.geom_itm), geom = coalesce(excluded.geom, plans.geom),
      geom_quality = case when excluded.geom_itm is null then plans.geom_quality else excluded.geom_quality end,
      source_updated_at = excluded.source_updated_at, current_hash = excluded.current_hash, last_seen_at = now()
    returning id`;
  const up = await c.query<{ id: string }>(planSql, [
    SOURCE_ID, canon.plan_number, canon.external_id, canon.name, canon.district, canon.municipality, canon.committee,
    canon.status, canon.stage, canon.authority_level, canon.objectives,
    canon.official_url && /^https:\/\//.test(canon.official_url) ? canon.official_url : null,
    canon.area_dunam, geomJson, canon.dates.last_update, hash, opts.isFixture ?? false,
  ]);
  const planId = up.rows[0]!.id;
  await c.query('update plans set last_publication_date = $2::date where id = $1', [planId, lastPublication]);

  await c.query(
    `insert into plan_versions (plan_id, source_id, scan_run_id, canonical_hash, raw_reference, fields_json)
     values ($1, $2, $3, $4, $5, $6) on conflict (plan_id, canonical_hash) do nothing`,
    [planId, SOURCE_ID, runId, hash, rawRef, JSON.stringify(canon)],
  );

  // Facts that come straight from source fields (not AI): one row per non-zero quantity.
  await c.query('delete from extracted_facts where plan_id = $1 and source_document_id is null and source_field is not null', [planId]);
  for (const [field, value] of Object.entries(canon.quantities)) {
    const meta = QUANTITY_FIELDS[field]!;
    await c.query(
      `insert into extracted_facts (plan_id, field, state, value, unit, confidence, source_field, explanation)
       values ($1, $2, $3, $4, $5, 'source_field', $6, $7)`,
      [planId, meta.label, meta.state, String(value), meta.unit, field, 'ערך כפי שמופיע בשדה XPLAN; לא חולץ ממסמך ולא נבדק מול התקנון.'],
    );
  }

  if (canon.dates.objection_deadline) {
    await c.query(
      `insert into objection_deadlines (plan_id, publication_date, deadline, source_field, source_url)
       values ($1, $2, $3, 'xplan.pl_rejection_date', $4) on conflict do nothing`,
      [planId, canon.dates.newspaper_publication ?? canon.dates.gazette_publication, canon.dates.objection_deadline, canon.official_url],
    );
  }

  let events = detectEvents(SOURCE_ID, prev?.fields_json ?? null, canon);
  if (opts.trigger === 'backfill' && !prev) {
    // Baseline import: do not flood the radar with historic plans.
    const recent = canon.dates.received && canon.dates.received >= addDays(israelDate(), -BASELINE_RECENT_DAYS);
    const today = israelDate();
    events = events.filter((e) =>
      (e.event_type === 'plan_new' && recent) ||
      (e.event_type === 'objection_deadline_published' && (canon.dates.objection_deadline ?? '') >= today));
  }

  let created = 0;
  let dup = 0;
  for (const e of events) {
    const r = await c.query<{ id: string }>(
      `insert into events (plan_id, source_id, scan_run_id, event_type, dedupe_key, title, detail, source_date, significance)
       values ($1, $2, $3, $4, $5, $6, $7, $8::date, $9) on conflict (dedupe_key) do nothing returning id`,
      [planId, SOURCE_ID, runId, e.event_type, e.dedupe_key, e.title, JSON.stringify(e.detail), e.source_date, e.significance],
    );
    if (r.rowCount) {
      created++;
      await createAlerts(c, r.rows[0]!.id, canon, e.event_type, e.significance);
    } else dup++;
  }
  return { kind: prev ? 'changed' : 'new', eventsCreated: created, duplicates: dup, lastUpdate: canon.dates.last_update };
}

/** Fan an event out to workspaces whose active watchlists match it. One alert per workspace+event. */
async function createAlerts(c: pg.PoolClient, eventId: string, p: CanonicalPlan, type: string, significance: string) {
  const wl = await c.query<{ id: string; workspace_id: string; rules: WatchRules }>('select id, workspace_id, rules from watchlists where active');
  for (const w of wl.rows) {
    if (!matchesWatchlist(w.rules, p, type, significance)) continue;
    await c.query(
      'insert into alerts (workspace_id, event_id, watchlist_id) values ($1, $2, $3) on conflict (workspace_id, event_id) do nothing',
      [w.workspace_id, eventId, w.id],
    );
  }
}

export interface WatchRules {
  districts?: string[];
  municipalities?: string[];
  event_types?: string[];
  min_significance?: 'high' | 'medium' | 'low';
  plan_numbers?: string[];
}

export function matchesWatchlist(r: WatchRules, p: CanonicalPlan, type: string, significance: string): boolean {
  const rank = { low: 0, medium: 1, high: 2 } as const;
  if (r.districts?.length && !r.districts.includes(p.district ?? '')) return false;
  if (r.municipalities?.length && !r.municipalities.includes(p.municipality ?? '')) return false;
  if (r.event_types?.length && !r.event_types.includes(type)) return false;
  if (r.plan_numbers?.length && !r.plan_numbers.includes(p.plan_number)) return false;
  if (r.min_significance && rank[significance as keyof typeof rank] < rank[r.min_significance]) return false;
  return true;
}

export async function runScan(opts: ScanOptions): Promise<ScanResult> {
  const log = opts.log ?? (() => {});
  const run = await openRun(opts);
  const result: ScanResult = {
    runId: run.id, runKey: run.key, status: 'succeeded', itemsSeen: 0, itemsNew: 0, itemsChanged: 0,
    itemsUnchanged: 0, eventsCreated: 0, duplicatesSkipped: 0, errors: [], cursorTo: null,
  };
  if (run.alreadyDone) {
    log(`run ${run.key} already succeeded — nothing to do`);
    return { ...result, status: 'skipped' };
  }
  log(`${run.resumed ? 'resuming' : 'starting'} run ${run.key} since ${run.cursorFrom}`);

  let maxUpdate: string | null = null;
  let carry: { key: string; attrs: XplanAttributes; geometries: NonNullable<XplanFeature['geometry']>[]; ref: string } | null = null;

  const processGroup = async (g: NonNullable<typeof carry>) => {
    result.itemsSeen++;
    try {
      const o = await withService((c) => upsertPlan(c, run.id, g.ref, g.attrs, g.geometries, opts));
      if (o.kind === 'new') result.itemsNew++;
      else if (o.kind === 'changed') result.itemsChanged++;
      else result.itemsUnchanged++;
      result.eventsCreated += o.eventsCreated;
      result.duplicatesSkipped += o.duplicates;
      if (o.lastUpdate && (!maxUpdate || o.lastUpdate > maxUpdate)) maxUpdate = o.lastUpdate;
    } catch (e) {
      result.errors.push({ plan: g.key, message: e instanceof Error ? e.message : String(e) });
    }
  };

  let fatal: string | null = null;
  try {
    outer: for await (const page of iteratePages(
      { sinceDate: opts.where ? undefined : run.cursorFrom ?? undefined, where: opts.where, pageSize: opts.pageSize, retryBackoffMs: opts.retryBackoffMs },
      opts.fetchImpl,
    )) {
      const groups = [...groupFeatures(page.features).entries()];
      for (let i = 0; i < groups.length; i++) {
        const [key, g] = groups[i]!;
        if (carry && carry.key === key) {
          carry.geometries.push(...g.geometries);
          continue;
        }
        if (carry) {
          await processGroup(carry);
          if (opts.limit && result.itemsSeen >= opts.limit) { carry = null; break outer; }
        }
        carry = { key, attrs: g.attrs, geometries: g.geometries, ref: page.requestUrl };
      }
      log(`page done: seen=${result.itemsSeen} new=${result.itemsNew} changed=${result.itemsChanged} unchanged=${result.itemsUnchanged} events=${result.eventsCreated} errors=${result.errors.length}`
        + (result.errors.length ? ` last_error=${result.errors[result.errors.length - 1]!.plan}: ${result.errors[result.errors.length - 1]!.message.slice(0, 300)}` : ''));
      await new Promise((r) => setTimeout(r, 250)); // be polite to the public service
    }
    if (carry) await processGroup(carry);
  } catch (e) {
    fatal = e instanceof SourceUnavailableError || e instanceof Error ? e.message : String(e);
    result.errors.push({ message: `מקור לא זמין: ${fatal}` });
  }

  // Mark what was read by section of the law. A failure here is reported but does not undo the scan.
  try { await tagPlans({ log }); } catch (e) { result.errors.push({ message: `סימון סעיפי חוק: ${e instanceof Error ? e.message : String(e)}` }); }

  result.status = fatal ? 'failed' : result.errors.length ? 'partial' : 'succeeded';
  result.cursorTo = maxUpdate;
  await withService(async (c) => {
    await c.query(
      `update scan_runs set status = $2, finished_at = now(), cursor_to = $3, items_seen = $4, items_new = $5,
         items_changed = $6, items_unchanged = $7, events_created = $8, duplicates_skipped = $9, errors = $10
       where id = $1`,
      [run.id, result.status, maxUpdate, result.itemsSeen, result.itemsNew, result.itemsChanged, result.itemsUnchanged,
       result.eventsCreated, result.duplicatesSkipped, JSON.stringify(result.errors.slice(0, 100))],
    );
    if (fatal) {
      await c.query('update source_cursors set last_error = $2 where source_id = $1', [SOURCE_ID, fatal]);
    } else if (!opts.where && !opts.limit) {
      await c.query(
        `insert into source_cursors (source_id, cursor_value, last_success_at, last_error) values ($1, $2, now(), null)
         on conflict (source_id) do update set
           cursor_value = nullif(greatest(coalesce(source_cursors.cursor_value, ''), coalesce(excluded.cursor_value, '')), ''),
           last_success_at = now(), last_error = null`,
        [SOURCE_ID, maxUpdate],
      );
    } else {
      await c.query('update source_cursors set last_success_at = now(), last_error = null where source_id = $1', [SOURCE_ID]);
    }
  });
  log(`run ${run.key} ${result.status}: ${JSON.stringify({ ...result, errors: result.errors.length })}`);
  return result;
}

/**
 * Approved plans whose compensation claim window (section 197) may still be open, but that were last updated before the
 * coverage window and so are not in the ordinary load. Read once; from then on the daily scan keeps approvals current.
 */
export async function loadApprovedPlans(plansSince: string, log: (m: string) => void, fetchImpl?: FetchLike) {
  const from = claimWindowStart(israelDate());
  if (plansSince <= from) return null;
  return runScan({
    trigger: 'backfill', runKey: `${SOURCE_ID}:approved-claims:${plansSince}`, fetchImpl, log,
    where: `station_desc = 'אישור' AND pl_date_8 >= DATE '${from}' AND last_update_date < DATE '${plansSince}'`,
  });
}
