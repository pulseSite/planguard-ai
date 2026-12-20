import { withService } from '../lib/db.ts';
import { complotUrl, fetchComplotNotices, type LocalNotice } from '../sources/complot.ts';
import { SourceUnavailableError, type FetchLike } from '../sources/xplan.ts';

const MAX_SITE_ID = 400;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const normPlan = (s: string) => s.replace(/\s+/g, '').replace(/[\u05be\u2013\u2014]/g, '-');

/**
 * Read local committees' notices (Complot) for a date range, one committee at a time with a long pause between
 * requests (the service rate-limits fast clients). Also probes a few unknown site ids per run to discover more
 * committees. Stops the whole run at the first block/rate-limit answer: no retries, no bypass.
 */
export async function syncLocalNotices(opts: { from: string; to: string; delayMs?: number; discover?: number; fetchImpl?: FetchLike; log?: (m: string) => void }) {
  const log = opts.log ?? (() => {});
  const delay = opts.delayMs ?? 20_000;
  let stored = 0, committees = 0, discovered = 0;

  const store = async (committeeId: number, siteId: number, notices: LocalNotice[]) => withService(async (c) => {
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

  const known = await withService((c) => c.query<{ id: number; site_id: number }>(
    "select id, site_id from local_committees where platform = 'complot' and active order by last_checked_at nulls first, site_id"));
  try {
    for (const k of known.rows) {
      try {
        const notices = await fetchComplotNotices(k.site_id, opts.from, opts.to, opts.fetchImpl);
        const n = await store(k.id, k.site_id, notices);
        stored += n; committees++;
        await withService((c) => c.query("update local_committees set last_checked_at = now(), last_status = $2, last_error = null where id = $1", [k.id, notices.length ? 'ok' : 'empty']));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await withService((c) => c.query("update local_committees set last_checked_at = now(), last_status = $2, last_error = $3 where id = $1",
          [k.id, e instanceof SourceUnavailableError ? 'blocked' : 'error', msg.slice(0, 300)]));
        if (e instanceof SourceUnavailableError) throw e;
        log(`local notices: site ${k.site_id} failed: ${msg}`);
      }
      await sleep(delay);
    }

    // Discovery: probe the next few never-seen site ids. An id with notices becomes an active committee
    // (named by the folder in its PDF links); an empty id is kept inactive so it is not probed again.
    const seen = new Set((await withService((c) => c.query<{ site_id: number }>("select site_id from local_committees where platform = 'complot'"))).rows.map((r) => r.site_id));
    let probes = opts.discover ?? 8;
    for (let id = 1; id <= MAX_SITE_ID && probes > 0; id++) {
      if (seen.has(id)) continue;
      probes--;
      const notices = await fetchComplotNotices(id, opts.from, opts.to, opts.fetchImpl);
      const folder = notices.map((x) => x.pdfUrl?.match(/gis-net\.co\.il\/([^/]+)\//)?.[1]).find(Boolean) ?? null;
      const row = await withService((c) => c.query<{ id: number }>(
        `insert into local_committees (platform, site_id, folder, active, last_checked_at, last_status) values ('complot', $1, $2, $3, now(), $4)
         on conflict (platform, site_id) do nothing returning id`, [id, folder, notices.length > 0, notices.length ? 'ok' : 'empty']));
      if (notices.length && row.rows[0]) { stored += await store(row.rows[0].id, id, notices); discovered++; }
      await sleep(delay);
    }
  } catch (e) {
    log(`local notices: stopped — ${e instanceof Error ? e.message : String(e)}`);
  }
  log(`local notices: ${committees} committees read, ${discovered} discovered, ${stored} new notices`);
  return { committees, discovered, stored };
}
