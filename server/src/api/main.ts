import { israelDate } from '../lib/time.ts';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildApp, relayEnabled } from './app.ts';
import { config } from '../lib/config.ts';
import { withService } from '../lib/db.ts';
import { loadApprovedPlans, runScan } from '../worker/scan.ts';
import { tagPlans } from '../worker/lawTags.ts';
import { claimWindowStart } from '../ai/lawTopics.ts';
import { syncPlanFeatures } from '../worker/features.ts';
import { analyzePendingPlans, aiAutoEnabled } from '../ai/objections.ts';
import { syncLocalNotices } from '../worker/localNotices.ts';
import { syncRenewal } from '../worker/renewal.ts';
import { syncPlanningCommittees } from '../worker/committees.ts';
import { migrate } from '../lib/migrate.ts';

const app = await buildApp();

// Serve the built custom element (for Wix "Server URL") when present.
const elementPath = process.env.ELEMENT_JS_PATH ?? path.resolve('web/dist/element/planguard-app.js');
app.get('/element/planguard-app.js', async (_req, reply) => {
  try {
    const js = await readFile(elementPath);
    return reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'public, max-age=300').header('Access-Control-Allow-Origin', '*').send(js);
  } catch {
    return reply.code(404).send({ error: 'element not built' });
  }
});

// Standalone page: the app itself at "/", so the service URL (or a custom domain) works without Wix.
// Only public values go into the page: the Supabase URL and its publishable key.
const supabaseUrl = process.env.PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_JWT_ISSUER?.replace(/\/auth\/v1\/?$/, '');
const supabaseKey = process.env.PUBLIC_SUPABASE_KEY;
const esc = (v: string) => v.replace(/[&"<>]/g, (ch) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[ch]!);
app.get('/', async (_req, reply) => {
  if (!supabaseUrl || !supabaseKey) return reply.code(503).type('text/plain; charset=utf-8').send('PUBLIC_SUPABASE_KEY is not set');
  const html = `<!doctype html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>PlanGuard AI</title>
<style>html,body{margin:0;height:100%;background:#0b1220}planguard-app{display:block;height:100dvh}</style>
<script type="module" src="/element/planguard-app.js"></script></head>
<body><planguard-app api-base="" supabase-url="${esc(supabaseUrl)}" supabase-anon-key="${esc(supabaseKey)}" theme="dark"></planguard-app></body></html>`;
  return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(html);
});
app.get('/robots.txt', async (_req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /\n'));

await app.listen({ port: config.port(), host: '0.0.0.0' });

// Built-in daily schedule: every 10 minutes check whether it is the scan hour (Asia/Jerusalem). The daily run key
// makes repeats within the hour no-ops, and an external scheduler calling /api/internal/scan is still supported.
if (process.env.INTERNAL_SCHEDULER !== '0') {
  let lastStartedDay = '';
  setInterval(() => {
    try {
      const day = israelDate();
      if (day === lastStartedDay) return; // once a day: later ticks would only log "nothing to do"
      const r = app.startDailyRun();
      if (r.started) { lastStartedDay = day; app.log.info('daily run started by the built-in scheduler'); }
    } catch (e) { app.log.error(e); }
  }, 10 * 60 * 1000).unref();
}

// Coverage window: PLANS_SINCE=YYYY-MM-DD keeps only plans updated in XPLAN on or after that date
// (plus everything from then on, via the daily scan). Older plans are removed unless a case uses them;
// they are public data and can be reloaded by lowering PLANS_SINCE.
const plansSince = process.env.PLANS_SINCE && /^\d{4}-\d{2}-\d{2}$/.test(process.env.PLANS_SINCE) ? process.env.PLANS_SINCE : undefined;

// A database error here must not take the API down: log it and keep serving /api/health.
try {
  await migrate(undefined, (m) => app.log.info(m));
  if (plansSince) {
    const del = await withService((c) => c.query(
      `delete from plans p where p.source_id = 'xplan' and p.is_fixture = false
         and (p.source_updated_at is null or p.source_updated_at < $1::date)
         and not exists (select 1 from cases k where k.plan_id = p.id)
         -- approved plans stay while a compensation claim (section 197) may still be filed
         and not (p.status = 'אישור' and p.last_publication_date is not null and p.last_publication_date >= $2::date)`,
      [plansSince, claimWindowStart(israelDate())]));
    app.log.info(`coverage window ${plansSince}: removed ${del.rowCount} older plans`);
  }
  // Plans never marked by section of the law, or marked by older rules.
  await tagPlans({ log: (m) => app.log.info(m) });
  // "Empty" = no backfill has finished for this window, so a restart mid-backfill starts it again (upserts are idempotent).
  const since = plansSince ?? '2000-01-01';
  const empty = await withService(async (c) => (await c.query<{ n: number }>(
    "select count(*)::int n from scan_runs where source_id = 'xplan' and trigger = 'backfill' and status = 'succeeded' and cursor_from <= $1", [since])).rows[0]!.n === 0);
  // Declared renewal complexes: a small table read weekly (skipped when read in the last 6 days), independent of the scan.
  if (process.env.AUTO_BACKFILL !== '0') syncRenewal({ log: (m) => app.log.info(m) }).catch((e) => app.log.error(e));
  if (process.env.AUTO_BACKFILL !== '0') syncPlanningCommittees({ log: (m) => app.log.info(m) }).catch((e) => app.log.error(e));
  if (empty && process.env.AUTO_BACKFILL !== '0') {
    app.log.info(`no finished backfill since ${since} — starting it`);
    runScan({ trigger: 'backfill', since, log: (m) => app.log.info(m) })
      .then(async (r) => {
        if (r.status === 'failed') return;
        await syncPlanFeatures({ since, relevantFrom: plansSince, log: (m) => app.log.info(m) });
        if (aiAutoEnabled()) await analyzePendingPlans({ relevantFrom: plansSince, limit: 60, log: (m) => app.log.info(m) });
        if (plansSince) await loadApprovedPlans(plansSince, (m) => app.log.info(m));
      })
      .catch((e) => app.log.error(e));
  } else if (process.env.AUTO_BACKFILL !== '0') {
    // Plans are loaded; read per-plan layers of relevant plans never read, then draft AI analyses not yet done.
    (async () => {
      await syncPlanFeatures({ since: '2999-01-01', relevantFrom: plansSince, log: (m) => app.log.info(m) });
      if (aiAutoEnabled()) await analyzePendingPlans({ relevantFrom: plansSince, limit: 60, log: (m) => app.log.info(m) });
      // First read of local committees' notices (once; afterwards the daily run keeps it current).
      const never = await withService(async (c) => (await c.query<{ n: number }>("select count(*)::int n from local_committees where active and (last_checked_at is null or (last_status = 'error' and last_checked_at < now() - interval '5 minutes'))")).rows[0]!.n);
      if (never > 0 && !relayEnabled()) {
        const f = new Date(); f.setUTCDate(f.getUTCDate() - 30);
        await syncLocalNotices({ from: f.toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), log: (m) => app.log.info(m) });
      }
      if (plansSince) await loadApprovedPlans(plansSince, (m) => app.log.info(m));
    })().catch((e) => app.log.error(e));
  }
} catch (e) {
  app.log.error({ err: e instanceof Error ? e.message : String(e) }, 'database check at startup failed; API keeps running');
}
