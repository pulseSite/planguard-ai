import { withService } from '../lib/db.ts';
import { complotUrl, fetchComplotNotices, parseComplotResults, type LocalNotice } from '../sources/complot.ts';
import { SourceUnavailableError, type FetchLike } from '../sources/xplan.ts';

export const MAX_SITE_ID = 400;
export const LOCAL_DELAY_MS = 20_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const normPlan = (s: string) => s.replace(/\s+/g, '').replace(/[\u05be\u2013\u2014]/g, '-');

export interface LocalJob { site_id: number; committee_id: number | null; url: string }

/**
 * Committees to read in this run: every active known committee (least recently checked first), then a few
 * never-seen site ids to discover more committees. Used by the in-server run and by the Israeli relay.
 */
export async function planLocalJobs(from: string, to: string, discover = 8): Promise<LocalJob[]> {
  return withService(async (c) => {
    const known = await c.query<{ id: number; site_id: number }>(
      "select id, site_id from local_committees where platform = 'complot' and active order by last_checked_at nulls first, site_id");
    const seen = new Set((await c.query<{ site_id: number }>("select site_id from local_committees where platform = 'complot'")).rows.map((r) => r.site_id));
    const jobs: LocalJob[] = known.rows.map((k) => ({ site_id: k.site_id, committee_id: k.id, url: complotUrl(k.site_id, from, to) }));
    for (let id = 1; id <= MAX_SITE_ID && discover > 0; id++) {
      if (seen.has(id)) continue;
      discover--;
      jobs.push({ site_id: id, committee_id: null, url: complotUrl(id, from, to) });
    }
    return jobs;
  });
}

async function storeNotices(committeeId: number, siteId: number, notices: LocalNotice[]) {
  return withService(async (c) => {
    let n = 0;
    for (const x of notices) {
      const plan = x.kind === 'plan'
        ? (await c.query<{ id: number }>("select id from plans where regexp_replace(plan_number, '\\s', '', 'g') = $1 limit 1", [normPlan(x.entityNumber)])).rows[0]?.id ?? null
        : null;
      const r = await c.query(
        `insert into local_notices (committee_id, kind, entity_number, publication_date, doc_type, description, pdf_url, plan_id, source_url)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (committee_id, kind, entity_number, publication_date, pdf_url) do update set last_seen_at = now()
         returning (xmax = 0) as inserted`,
        [committeeId, x.kind, x.entityNumber, x.publicationDate, x.docType, x.description, x.pdfUrl, plan, complotUrl(siteId, x.publicationDate, x.publicationDate)]);
      if (r.rows[0]?.inserted) n++;
    }
    return n;
  });
}

/**
 * Record one committee's answer: parsed notices, or the failure. Returns how many notices were new.
 * Throws SourceUnavailableError when the service blocked us (the caller must stop the run).
 */
export async function ingestLocalResult(siteId: number, result: { notices: LocalNotice[] } | { error: Error }): Promise<{ stored: number; discovered: boolean }> {
  const row = await withService((c) => c.query<{ id: number; active: boolean }>(
    "select id, active from local_committees where platform = 'complot' and site_id = $1", [siteId]));
  const k = row.rows[0];
  if ('error' in result) {
    const e = result.error;
    if (k) {
      await withService((c) => c.query("update local_committees set last_checked_at = now(), last_status = $2, last_error = $3 where id = $1",
        [k.id, e instanceof SourceUnavailableError ? 'blocked' : 'error', e.message.slice(0, 300)]));
    }
    if (e instanceof SourceUnavailableError) throw e;
    return { stored: 0, discovered: false };
  }
  const notices = result.notices;
  if (k) {
    const stored = await storeNotices(k.id, siteId, notices);
    await withService((c) => c.query("update local_committees set last_checked_at = now(), last_status = $2, last_error = null where id = $1", [k.id, notices.length ? 'ok' : 'empty']));
    return { stored, discovered: false };
  }
  // Discovery: an id with notices becomes an active committee (named by the folder in its PDF links);
  // an empty id is kept inactive so it is not probed again.
  const folder = notices.map((x) => x.pdfUrl?.match(/gis-net\.co\.il\/([^/]+)\//)?.[1]).find(Boolean) ?? null;
  const ins = await withService((c) => c.query<{ id: number }>(
    `insert into local_committees (platform, site_id, folder, active, last_checked_at, last_status) values ('complot', $1, $2, $3, now(), $4)
     on conflict (platform, site_id) do nothing returning id`, [siteId, folder, notices.length > 0, notices.length ? 'ok' : 'empty']));
  if (notices.length && ins.rows[0]) return { stored: await storeNotices(ins.rows[0].id, siteId, notices), discovered: true };
  return { stored: 0, discovered: false };
}

/** Parse a results page that the Israeli relay fetched, and record it. */
export async function ingestRelayedHtml(siteId: number, html: string | null, httpStatus: number, error?: string) {
  let result: { notices: LocalNotice[] } | { error: Error };
  if (error) result = { error: new SourceUnavailableError(`complot via relay: ${error.slice(0, 200)}`) };
  else if (httpStatus === 403 || httpStatus === 429 || httpStatus === 503) result = { error: new SourceUnavailableError(`complot via relay: HTTP ${httpStatus} (blocked or rate limited; not retried)`) };
  else if (httpStatus !== 200 || html === null) result = { error: new Error(`complot via relay: HTTP ${httpStatus}`) };
  else {
    try { result = { notices: parseComplotResults(html) }; } catch (e) { result = { error: e as Error }; }
  }
  return ingestLocalResult(siteId, result);
}

/**
 * Read local committees' notices (Complot) for a date range, one committee at a time with a long pause between
 * requests (the service rate-limits fast clients). Also probes a few unknown site ids per run to discover more
 * committees. Stops the whole run at the first block/rate-limit answer: no retries, no bypass.
 */
export async function syncLocalNotices(opts: { from: string; to: string; delayMs?: number; discover?: number; fetchImpl?: FetchLike; log?: (m: string) => void }) {
  const log = opts.log ?? (() => {});
  const delay = opts.delayMs ?? LOCAL_DELAY_MS;
  let stored = 0, committees = 0, discovered = 0;
  const jobs = await planLocalJobs(opts.from, opts.to, opts.discover ?? 8);
  try {
    for (const j of jobs) {
      let result: { notices: LocalNotice[] } | { error: Error };
      try { result = { notices: await fetchComplotNotices(j.site_id, opts.from, opts.to, opts.fetchImpl) }; }
      catch (e) { result = { error: e instanceof Error ? e : new Error(String(e)) }; }
      const out = await ingestLocalResult(j.site_id, result);
      if ('error' in result) log(`local notices: site ${j.site_id} failed: ${result.error.message}`);
      else if (j.committee_id) committees++;
      stored += out.stored; if (out.discovered) discovered++;
      await sleep(delay);
    }
  } catch (e) {
    log(`local notices: stopped — ${e instanceof Error ? e.message : String(e)}`);
  }
  log(`local notices: ${committees} committees read, ${discovered} discovered, ${stored} new notices`);
  return { committees, discovered, stored };
}
