import { createHash } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import { z } from 'zod';
import type pg from 'pg';
import { withUser, withService } from '../lib/db.ts';
import { HttpError, asUser, workspaceOf } from './common.ts';
import { registerExtras } from './extras.ts';
import { config } from '../lib/config.ts';
import { requireRelay, requireScheduler, requireUser } from './auth.ts';
import { readFile } from 'node:fs/promises';
import { runScan } from '../worker/scan.ts';
import { syncPlanFeatures } from '../worker/features.ts';
import { israelDate } from '../lib/time.ts';
import { renderCaseReport } from './report.ts';
import { ACTIVE_CASE_STATUSES, CASE_STATUSES } from '../lib/caseStatus.ts';
import { renderPlanReport } from './planReport.ts';
import { syncLocalNotices, planLocalJobs, ingestRelayedHtml, LOCAL_DELAY_MS, MAX_SITE_ID } from '../worker/localNotices.ts';
import { SourceUnavailableError } from '../sources/xplan.ts';
import { syncRenewal } from '../worker/renewal.ts';
import { syncPlanningCommittees } from '../worker/committees.ts';
import { LAW_DISCLAIMER_HE } from '../ai/legal.ts';
import { LAW_LABEL_HE, LAW_LEVELS, LAW_TOPICS, NOTICE_TOPICS, noticeLawSql, type LawTags, type LawTopic } from '../ai/lawTopics.ts';
import { aiEnabled, analyzePendingPlans, analyzePlan, buildEvidence, displayLabel, evidenceHash, monthlyBudgetUsd, AI_MODEL, aiAutoEnabled } from '../ai/objections.ts';

const DEFAULT_BANDS = [50, 100, 200, 500];
const MAX_PDF_BYTES = 30 * 1024 * 1024; // the model reads PDFs up to 32 MB per request

/** Relevance date: plans officially published on/after it (objection period may still be open). Unset = everything. */
const relevantFrom = (): string | undefined => {
  const v = process.env.PLANS_SINCE;
  return v && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) ? v : undefined;
};
// Published = made public since the window start (newspaper/gazette), or an early section 77/78 notice updated since then.
const publishedSql = (alias = 'p') => {
  const d = relevantFrom();
  return d ? `(${alias}.last_publication_date >= '${d}'::date or ((${alias}.status like '%77/78%' or ${alias}.status = 'במילוי תנאים להפקדה') and ${alias}.source_updated_at >= '${d}'::date))` : 'true';
};
// Actionable = what the site shows: plans still open for objection (in deposit, deadline not passed) or an early
// 77/78 notice (plan in preparation), or a plan the committee decided to deposit (במילוי תנאים להפקדה). Plans that can no longer be objected to are not shown (user decision 2026-12-20).
const ACTIONABLE = (alias = 'p') => `(${alias}.status like '%77/78%' or ${alias}.status = 'במילוי תנאים להפקדה' or (${alias}.status like '%הפקדה%' and (
    -- deadline from the source still ahead, or (no source deadline) the 60-day estimate not passed by more than a week
    exists (select 1 from objection_deadlines od where od.plan_id = ${alias}.id and od.deadline >= (now() at time zone 'Asia/Jerusalem')::date)
    or (not exists (select 1 from objection_deadlines od where od.plan_id = ${alias}.id and od.deadline is not null)
        and ${alias}.last_publication_date + 67 >= (now() at time zone 'Asia/Jerusalem')::date))))`;
const relevantSql = (alias = 'p') => (relevantFrom() ? `(${publishedSql(alias)} and ${ACTIONABLE(alias)})` : 'true');

const planListQuery = z.object({
  scope: z.enum(['relevant', 'published', 'all']).default('relevant'),
  district: z.string().max(40).optional(),
  municipality: z.string().max(80).optional(),
  status: z.string().max(60).optional(),
  q: z.string().max(100).optional(),
  updated_since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bbox: z.string().regex(/^-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+$/).optional(),
  open_objections: z.enum(['1']).optional(),
  law: z.enum(LAW_TOPICS).optional(),
  law_level: z.string().max(20).optional(),
  cursor: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

function planFilters(q: z.infer<typeof planListQuery>) {
  const where: string[] = ['true'];
  const args: unknown[] = [];
  const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replaceAll('$?', `$${args.length}`)); };
  // An explicit status filter (e.g. אישור) searches all published plans, not only the actionable ones.
  if (q.scope === 'published') where.push(publishedSql('p'));
  else if (q.scope === 'relevant') where.push(relevantSql('p'));
  if (q.district) add('p.district = $?', q.district);
  if (q.municipality) add('p.municipality = $?', q.municipality);
  if (q.status) add('p.status = $?', q.status);
  if (q.updated_since) add('p.source_updated_at >= $?::date', q.updated_since);
  if (q.q) add("(p.plan_number ilike $? || '%' or p.name ilike '%' || $? || '%' or p.municipality ilike $? || '%')", q.q.replace(/[%_]/g, ''));
  if (q.bbox) {
    const [w, so, e, n] = q.bbox.split(',').map(Number);
    args.push(w, so, e, n);
    const k = args.length;
    where.push(`p.geom && st_makeenvelope($${k - 3}, $${k - 2}, $${k - 1}, $${k}, 4326)`);
  }
  if (q.open_objections) where.push(`exists (select 1 from objection_deadlines d where d.plan_id = p.id and d.deadline >= (now() at time zone 'Asia/Jerusalem')::date)`);
  if (q.law) {
    where.push(lawSql(q.law));
    if (q.law_level) add(`p.law_tags->'${q.law}'->>'level' = $?`, q.law_level);
  }
  return { where: where.join(' and '), args };
}

// Committee notices still inside a typical objection window (deposits 60 days; relief and non-conforming use 15, with a margin).
const noticeOpenSql = `(n.publication_date >= (now() at time zone 'Asia/Jerusalem')::date - case when n.doc_type like '%הפקד%' then 60 else 21 end)`;

const PLAN_ORDER = 'p.last_publication_date desc nulls last, p.source_updated_at desc nulls last, p.id desc';

/** Compensation claims (section 197) can only be filed for a limited time: past ones drop out by themselves. */
const lawSql = (t: LawTopic) => t === 's197'
  ? `p.law_tags->'s197'->>'until' >= to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD')`
  : `p.law_tags->'${t}' is not null`;
/** What each section's button counts and lists by default: plans one can still act on; section 197 is about approved plans. */
const lawScopeSql = (t: LawTopic) => (t === 's197' ? 'true' : relevantSql('p'));

function lawOnPlan(tags: LawTags) {
  return LAW_TOPICS.flatMap((topic) => { const t = tags[topic]; return t ? [{ topic, level: t.level, label: LAW_LABEL_HE[topic][t.level], until: t.until ?? null }] : []; });
}

export async function buildApp(opts: { onRoute?: (route: { method: string | string[]; url: string }) => void } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization'] } });
  if (opts.onRoute) app.addHook('onRoute', opts.onRoute); // tests: list every route
  // Plan documents are uploaded as raw PDF bytes (no multipart): the route checks the PDF signature itself.
  app.addContentTypeParser('application/pdf', { parseAs: 'buffer', bodyLimit: MAX_PDF_BYTES }, (_req, body, done) => done(null, body));
  await app.register(cors, { origin: config.allowedOrigins(), credentials: false, methods: ['GET', 'POST', 'PATCH', 'DELETE'] });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'פרמטרים לא תקינים', issues: err.issues });
    app.log.error(err);
    return reply.code(500).send({ error: 'שגיאת שרת' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  // ─────────── everything below requires a signed-in, invited member ───────────
  app.register(async (r) => {
    r.addHook('preHandler', requireUser);

    r.get('/api/me', (req) => withUser(req.user!.id, async (c) => {
      const m = await c.query(`select m.workspace_id, m.role, w.name from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = auth.uid() and m.active`);
      if (!m.rowCount) throw new HttpError(403, 'המשתמש אינו מורשה למערכת');
      return { user: { id: req.user!.id, email: req.user!.email }, workspaces: m.rows };
    }));

    registerExtras(r, { relevantSql });

    r.get('/api/stats', (req) => asUser(req, async (c) => {
      const s = await c.query(`
        select
          (select count(*) from events where event_type = 'plan_new' and detected_at > now() - interval '7 days')::int as new_plans_7d,
          (select count(*) from events where event_type in ('status_changed','deposited','approved') and detected_at > now() - interval '7 days')::int as status_updates_7d,
          (select count(distinct plan_id) from objection_deadlines where deadline >= (now() at time zone 'Asia/Jerusalem')::date)::int as open_deadlines,
          (select count(distinct plan_id) from objection_deadlines where deadline >= (now() at time zone 'Asia/Jerusalem')::date and verification_state = 'verified')::int as open_deadlines_verified,
          (select count(*) from plans p where p.status = 'הפקדה להתנגדויות/השגות' and ${relevantSql('p')})::int as in_deposit,
          (select count(*) from plans p where p.status = 'במילוי תנאים להפקדה' and ${relevantSql('p')})::int as approaching_deposit,
          (select count(*) from plans p where ${relevantSql('p')})::int as plans_relevant,
          (select count(*) from cases where status = any($1::text[]))::int as active_cases,
          (select count(*) from plans)::int as plans_total,
          (select max(finished_at) from scan_runs where status in ('succeeded','partial')) as last_scan_at`, [ACTIVE_CASE_STATUSES]);
      const law = await c.query(`select ${LAW_TOPICS.map((t) => `count(*) filter (where ${lawSql(t)} and ${lawScopeSql(t)})::int as ${t}`).join(', ')},
          (select count(*) from local_notices n where 's149' = any(${noticeLawSql('n')}) and ${noticeOpenSql})::int as notices_s149 from plans p`);
      return { ...s.rows[0], law: law.rows[0] };
    }));

    r.get('/api/facets', (req) => asUser(req, async (c) => {
      const d = await c.query(`select district as v, count(*)::int n from plans p where district is not null and ${relevantSql('p')} group by 1 order by 1`);
      const m = await c.query(`select municipality as v, count(*)::int n from plans p where municipality is not null and ${relevantSql('p')} group by 1 order by 1 limit 500`);
      const s = await c.query(`select status as v, count(*)::int n from plans p where status is not null and ${relevantSql('p')} group by 1 order by 2 desc`);
      return { districts: d.rows, municipalities: m.rows, statuses: s.rows };
    }));

    r.get('/api/plans', (req) => asUser(req, async (c) => {
      const q = planListQuery.parse(req.query);
      const f = planFilters(q);
      const args = [...f.args];
      // By section of the law: the strongest match first; for compensation, the claim window that closes first.
      let order = PLAN_ORDER;
      if (q.law === 's197') order = `p.law_tags->'s197'->>'until', p.id`;
      else if (q.law) {
        args.push(LAW_LEVELS[q.law]);
        order = `array_position($${args.length}::text[], p.law_tags->'${q.law}'->>'level'), ${PLAN_ORDER}`;
      }
      // Most recently updated in the source first; the cursor is an offset into that order.
      const offset = q.cursor ?? 0;
      args.push(q.limit + 1, offset);
      const rows = await c.query(`
        select p.id, p.plan_number, p.name, p.law_tags, p.district, p.municipality, p.committee, p.status, p.stage, p.official_url,
               p.source_updated_at, p.last_publication_date, p.last_seen_at, p.is_fixture, p.geom_quality,
               st_x(st_pointonsurface(p.geom)) as lon, st_y(st_pointonsurface(p.geom)) as lat,
               (select json_build_object('deadline', d.deadline, 'state', d.verification_state)
                  from objection_deadlines d where d.plan_id = p.id order by d.deadline desc limit 1) as objection
          from plans p where ${f.where}
         order by ${order} limit $${args.length - 1} offset $${args.length}`, args);
      const more = rows.rows.length > q.limit;
      const items = rows.rows.slice(0, q.limit).map(({ law_tags, ...p }) => ({ ...p, law: lawOnPlan(law_tags) }));
      return { items, next_cursor: more ? offset + q.limit : null };
    }));

    // Viewport GeoJSON for the map: simplified geometries, capped, never the whole country at once.
    r.get('/api/plans.geojson', (req) => asUser(req, async (c) => {
      const q = planListQuery.extend({ zoom: z.coerce.number().min(0).max(22).default(12) }).parse(req.query);
      if (!q.bbox) throw new HttpError(400, 'bbox נדרש');
      const f = planFilters(q);
      const tolerance = q.zoom >= 15 ? 0 : q.zoom >= 13 ? 0.00002 : q.zoom >= 11 ? 0.0001 : 0.0005;
      const args = [...f.args, tolerance];
      const res = await c.query(`
        select json_build_object('type','FeatureCollection','features', coalesce(json_agg(json_build_object(
          'type','Feature','id', p.id,
          'geometry', st_asgeojson(st_simplifypreservetopology(p.geom, $${args.length}), 6)::json,
          'properties', json_build_object('id', p.id, 'plan_number', p.plan_number, 'name', p.name, 'status', p.status, 'stage', p.stage,
                                          'is_fixture', p.is_fixture)
        )), '[]'::json), 'truncated', count(*) >= 1500) as fc
        from (select * from plans p where ${f.where} and p.geom is not null order by p.source_updated_at desc nulls last limit 1500) p`, args);
      return res.rows[0].fc;
    }));

    r.get<{ Params: { number: string } }>('/api/plans/:number', (req) => asUser(req, async (c) => {
      const p = await c.query(`
        select p.*, st_asgeojson(p.geom, 6)::json as geometry, st_area(p.geom_itm) as area_m2_computed,
               s.name as source_name, s.license as source_license, s.attribution as source_attribution, s.coverage_note
          from plans p join sources s on s.id = p.source_id where p.plan_number = $1
          order by p.source_id limit 1`, [req.params.number]);
      const plan = p.rows[0];
      if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
      delete plan.geom; delete plan.geom_itm;
      const [versions, facts, deadlines, events, documents, cases] = await Promise.all([
        c.query('select id, captured_at, canonical_hash, raw_reference, fields_json from plan_versions where plan_id = $1 order by captured_at desc', [plan.id]),
        c.query('select field, state, value, unit, confidence, source_field, source_document_id, page_or_section, explanation from extracted_facts where plan_id = $1 order by state, field', [plan.id]),
        c.query('select publication_date, deadline, source_field, source_url, verification_state, checked_at from objection_deadlines where plan_id = $1 order by deadline desc', [plan.id]),
        c.query('select id, event_type, title, detail, source_date, detected_at, significance from events where plan_id = $1 order by detected_at desc, id desc', [plan.id]),
        c.query("select id, official_url, doc_type, published_at, extraction_status, storage_path = 'db' as stored, size_bytes, created_at from documents where plan_id = $1 order by created_at desc", [plan.id]),
        c.query('select id, title, status from cases where plan_id = $1', [plan.id]),
      ]);
      return { plan, versions: versions.rows, facts: facts.rows, deadlines: deadlines.rows, events: events.rows, documents: documents.rows, cases: cases.rows };
    }));

    // What the plan itself marks, from XPLAN's per-plan layers: land designations and entities
    // (e.g. "מבנה להריסה", "דרך לביטול", "עץ לעקירה"). The plan's statements, worded as "השפעה אפשרית".
    r.get<{ Params: { number: string } }>('/api/plans/:number/features', (req) => asUser(req, async (c) => {
      const p = await c.query<{ id: number; features_checked_at: string | null }>(
        "select id, features_checked_at from plans where plan_number = $1 order by source_id limit 1", [req.params.number]);
      const plan = p.rows[0];
      if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
      const landuse = await c.query(`
        select mavat_name as name, count(*)::int as cells, round(sum(legal_area_dunam)::numeric, 3) as legal_dunam,
               round((sum(computed_area_m2) / 1000)::numeric, 3) as computed_dunam
          from plan_features where plan_id = $1 and layer = 'landuse' group by 1 order by sum(computed_area_m2) desc nulls last`, [plan.id]);
      const entities = await c.query(`
        select layer, mavat_name as name, count(*)::int as n,
               round((sum(case when layer = 'entity_polygon' then computed_area_m2 end))::numeric, 0) as area_m2,
               round((sum(case when layer = 'entity_line' then st_length(geom_itm) end))::numeric, 0) as length_m
          from plan_features where plan_id = $1 and layer <> 'landuse' group by 1, 2 order by 3 desc`, [plan.id]);
      const meta = await c.query(`select max(captured_at) as captured_at, max(source_updated_at) as source_updated_at,
                                         array_agg(distinct source_layer_url) as sources from plan_features where plan_id = $1`, [plan.id]);
      return { checked_at: plan.features_checked_at, ...meta.rows[0], landuse: landuse.rows, entities: entities.rows };
    }));

    // AI draft of possible objection points (draft for professional review; every point cites evidence ids).
    r.get<{ Params: { number: string } }>('/api/plans/:number/analysis', (req) => asUser(req, async (c) => {
      const p = await c.query<{ id: number }>("select id from plans where plan_number = $1 order by source_id limit 1", [req.params.number]);
      const plan = p.rows[0];
      if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
      const built = await buildEvidence(c, plan.id);
      const evidence = built?.evidence ?? [];
      const a = await c.query(`select id, input_hash, model, served_model, status, result, cost_usd, error, trigger, created_at
                                 from plan_ai_analyses where plan_id = $1 order by (status = 'succeeded') desc, created_at desc limit 1`, [plan.id]);
      const spent = await c.query<{ s: string | null }>(
        "select sum(cost_usd) s from plan_ai_analyses where created_at >= date_trunc('month', now() at time zone 'Asia/Jerusalem') at time zone 'Asia/Jerusalem'");
      const latest = a.rows[0] ?? null;
      return {
        enabled: aiEnabled(), model: AI_MODEL,
        budget: { monthly_usd: monthlyBudgetUsd(), spent_usd: Number(spent.rows[0]?.s ?? 0) },
        analysis: latest, stale: latest ? latest.input_hash !== evidenceHash(evidence) : null,
        evidence: evidence.map((e) => ({ id: e.id, label: displayLabel(e.label), value: e.value, source: e.source })),
        // Check against planning law, from the plan's own data. Works without the model; never legal advice.
        legal: { disclaimer: LAW_DISCLAIMER_HE, checked_at: new Date().toISOString(), results: built?.legal ?? [] },
      };
    }));

    // Per-plan handoff document (A4 HTML; the browser saves it as PDF). Sourced values only, no contact details.
    r.get<{ Params: { number: string } }>('/api/plans/:number/report', async (req, reply) => {
      const out = await asUser(req, async (c) => {
        const p = await c.query(`
          select p.*, st_area(p.geom_itm) as area_m2_computed, s.name as source_name, s.attribution as source_attribution
            from plans p join sources s on s.id = p.source_id where p.plan_number = $1 order by p.source_id limit 1`, [req.params.number]);
        const plan = p.rows[0];
        if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
        delete plan.geom; delete plan.geom_itm;
        const [version, deadlines, landuse, entities, analysis, documents, notices, events] = await Promise.all([
          c.query('select fields_json from plan_versions where plan_id = $1 order by captured_at desc, id desc limit 1', [plan.id]),
          c.query('select publication_date, deadline, verification_state, checked_at from objection_deadlines where plan_id = $1 order by deadline desc', [plan.id]),
          c.query(`select mavat_name as name, count(*)::int as cells, round(sum(legal_area_dunam)::numeric, 3) as legal_dunam,
                          round((sum(computed_area_m2) / 1000)::numeric, 3) as computed_dunam
                     from plan_features where plan_id = $1 and layer = 'landuse' group by 1 order by sum(computed_area_m2) desc nulls last`, [plan.id]),
          c.query(`select layer, mavat_name as name, count(*)::int as n,
                          round((sum(case when layer = 'entity_polygon' then computed_area_m2 end))::numeric, 0) as area_m2,
                          round((sum(case when layer = 'entity_line' then st_length(geom_itm) end))::numeric, 0) as length_m
                     from plan_features where plan_id = $1 and layer <> 'landuse' group by 1, 2 order by 3 desc limit 40`, [plan.id]),
          c.query(`select status, result, created_at from plan_ai_analyses where plan_id = $1 and status = 'succeeded' order by created_at desc limit 1`, [plan.id]),
          c.query("select id, doc_type, size_bytes, created_at from documents where plan_id = $1 and storage_path = 'db' order by created_at desc", [plan.id]),
          c.query(`select n.publication_date, n.doc_type, n.description, n.last_seen_at, lc.name as committee_name
                     from local_notices n join local_committees lc on lc.id = n.committee_id
                    where n.plan_id = $1 order by n.publication_date desc limit 20`, [plan.id]),
          c.query('select title, source_date, detected_at from events where plan_id = $1 order by detected_at desc, id desc limit 15', [plan.id]),
        ]);
        const built = await buildEvidence(c, plan.id);
        await c.query("insert into audit_events (workspace_id, actor, action, object_ref) select workspace_id, auth.uid(), 'plan.report', $1 from memberships where user_id = auth.uid() limit 1", [`plan:${plan.plan_number}`]);
        return { plan, version: version.rows[0], deadlines: deadlines.rows, landuse: landuse.rows, entities: entities.rows, analysis: analysis.rows[0] ?? null,
                 documents: documents.rows, notices: notices.rows, events: events.rows, evidence: built?.evidence ?? [], legal: built?.legal ?? [] };
      });
      const ids = out.documents.map((x: any) => Number(x.id));
      const names = ids.length ? (await withService((c) => c.query<{ document_id: number; file_name: string }>(
        'select document_id, file_name from document_files where document_id = any($1::bigint[])', [ids]))).rows : [];
      const nameById = new Map(names.map((n) => [Number(n.document_id), n.file_name]));
      const html = renderPlanReport({
        plan: out.plan, dates: (out.version?.fields_json as any)?.dates ?? {}, deadlines: out.deadlines, landuse: out.landuse, entities: out.entities,
        featuresCheckedAt: out.plan.features_checked_at, analysis: out.analysis,
        evidence: out.evidence.map((e) => ({ id: e.id, label: displayLabel(e.label), source: e.source })),
        documents: out.documents.map((x: any) => ({ ...x, file_name: nameById.get(Number(x.id)) })), notices: out.notices, events: out.events,
        today: israelDate(new Date()), legal: out.legal,
      });
      return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html);
    });

    r.post<{ Params: { number: string } }>('/api/plans/:number/analysis', (req) => asUser(req, async (c) => {
      if (!aiEnabled()) throw new HttpError(409, 'ניתוח AI לא מופעל: חסר מפתח API בשרת');
      const p = await c.query<{ id: number }>("select id from plans where plan_number = $1 order by source_id limit 1", [req.params.number]);
      const plan = p.rows[0];
      if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
      const recent = await c.query("select 1 from plan_ai_analyses where plan_id = $1 and trigger = 'manual' and created_at > now() - interval '10 minutes'", [plan.id]);
      if (recent.rowCount) throw new HttpError(429, 'ניתוח ידני כבר רץ לתוכנית זו בעשר הדקות האחרונות');
      const out = await analyzePlan(plan.id, { trigger: 'manual', force: true, log: (m) => req.log.info(m) });
      if (out === 'budget') throw new HttpError(409, 'הגעתם לתקרת ההוצאה החודשית לניתוח AI');
      return { status: out };
    }));

    // Upload a plan document (PDF) so it can be downloaded here and analyzed in full.
    r.post<{ Params: { number: string }; Querystring: { doc_type?: string; name?: string; analyze?: string } }>('/api/plans/:number/documents', { bodyLimit: MAX_PDF_BYTES }, async (req, reply) => {
      const body = req.body as Buffer;
      if (!Buffer.isBuffer(body) || body.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(400, 'יש להעלות קובץ PDF');
      const docType = ['takanon', 'tasrit', 'nispach', 'other'].includes(req.query.doc_type ?? '') ? req.query.doc_type! : 'other';
      const fileName = (req.query.name ?? 'document.pdf').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 150);
      const hash = createHash('sha256').update(body).digest('hex');
      const out = await asUser(req, async (c) => {
        const p = await c.query<{ id: number; official_url: string | null }>("select id, official_url from plans where plan_number = $1 order by source_id limit 1", [req.params.number]);
        const plan = p.rows[0];
        if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
        return withService(async (s) => {
          const d = await s.query<{ id: number }>(
            `insert into documents (plan_id, official_url, doc_type, version_hash, storage_path, mime_type, size_bytes, extraction_status, published_at)
             values ($1, $2, $3, $4, 'db', 'application/pdf', $5, 'pending', null)
             on conflict (plan_id, official_url, version_hash) do update set doc_type = excluded.doc_type returning id`,
            [plan.id, plan.official_url?.startsWith('https://') ? plan.official_url : 'https://mavat.iplan.gov.il/', docType, hash, body.length]);
          const id = d.rows[0]!.id;
          await s.query(`insert into document_files (document_id, file_name, content, uploaded_by) values ($1, $2, $3, $4)
                         on conflict (document_id) do update set file_name = excluded.file_name`, [id, fileName, body, req.user!.id]);
          await s.query("insert into audit_events (actor, action, object_ref) values ($1, 'document_uploaded', $2)", [req.user!.id, `documents/${id}`]);
          return { id, planId: plan.id };
        });
      });
      // analyze=0 (documents sent from the מבא"ת helper): store only; the member presses "נתח" when the plan interests them.
      if (req.query.analyze === '0') return reply.code(201).send({ id: out.id, analysis: 'skipped' });
      // Re-analyze with the document in the background (input hash changes, so it will not be skipped).
      analyzePlan(out.planId, { trigger: 'manual', log: (m) => req.log.info(m) }).catch((e) => req.log.error(e));
      return reply.code(201).send({ id: out.id, analysis: aiEnabled() ? 'started' : 'disabled' });
    });

    r.get<{ Params: { id: string } }>('/api/documents/:id/file', async (req, reply) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id)) throw new HttpError(400, 'מזהה לא תקין');
      await asUser(req, async (c) => { // membership + the document row must be visible to the member
        const v = await c.query('select 1 from documents where id = $1', [id]);
        if (!v.rowCount) throw new HttpError(404, 'מסמך לא נמצא');
      });
      const f = await withService((c) => c.query<{ file_name: string; content: Buffer }>('select file_name, content from document_files where document_id = $1', [id]));
      const file = f.rows[0];
      if (!file) throw new HttpError(404, 'הקובץ לא שמור במערכת');
      return reply.header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="document-${id}.pdf"; filename*=UTF-8''${encodeURIComponent(file.file_name)}`)
        .send(file.content);
    });

    // Local committees' notices still inside a typical objection window (הקלה/שימוש חורג: 14 days; deposits: 60).
    // Members can ask for a fresh read of the committees (picked up by the relay within 15 minutes).
    r.post('/api/local-notices/refresh', async (req, reply) => {
      await asUser(req, async (c) => { await c.query('select 1'); });
      if (!relayEnabled()) return reply.code(409).send({ error: 'סריקת הוועדות לא מוגדרת בשרת' });
      if (Date.now() - Math.max(relayState.requestedAt, relayState.startedAt) < 30 * 60 * 1000) return { queued: true, already: true };
      relayState.requestedAt = Date.now();
      return { queued: true };
    });

    r.get<{ Querystring: { committee?: string; kind?: string; q?: string; law?: string } }>('/api/local-notices', (req) => asUser(req, async (c) => {
      const args: unknown[] = [];
      const where = [noticeOpenSql];
      if ((NOTICE_TOPICS as readonly string[]).includes(req.query.law ?? '')) { args.push(req.query.law); where.push(`$${args.length} = any(${noticeLawSql('n')})`); }
      if (req.query.committee) { args.push(Number(req.query.committee)); where.push(`n.committee_id = $${args.length}`); }
      if (req.query.kind === 'plan' || req.query.kind === 'request') { args.push(req.query.kind); where.push(`n.kind = $${args.length}`); }
      if (req.query.q) { args.push(`%${req.query.q.slice(0, 60)}%`); where.push(`(n.entity_number ilike $${args.length} or n.description ilike $${args.length} or n.doc_type ilike $${args.length})`); }
      const items = await c.query(`
        select n.id, n.kind, n.entity_number, n.publication_date, n.doc_type, n.description, n.pdf_url, n.first_seen_at, ${noticeLawSql('n')} as law,
               k.id as committee_id, coalesce(k.name, k.folder) as committee, p.plan_number
          from local_notices n join local_committees k on k.id = n.committee_id left join plans p on p.id = n.plan_id
         where ${where.join(' and ')} order by n.publication_date desc, n.id desc limit 500`, args);
      const committees = await c.query(`select id, coalesce(name, folder) as name, last_checked_at, last_status from local_committees where active order by 2`);
      const coverage = await c.query(`select count(*) filter (where active)::int as active, count(*) filter (where last_status = 'blocked')::int as blocked,
                                             max(last_checked_at) as last_checked_at from local_committees`);
      return { items: items.rows, committees: committees.rows, coverage: coverage.rows[0] };
    }));

    // Coverage: every planning committee in the country, which system it publishes its own notices through,
    // and whether we read it (last check, notices in the last 30 days). Committees found by the scan but not yet
    // linked to a name are listed separately, so nothing is silent.
    r.get('/api/coverage/committees', (req) => asUser(req, async (c) => {
      const items = await c.query(`
        with link as (
          select p.id as pid, lc.id as lcid, lc.last_checked_at, lc.last_status
            from planning_committees p join local_committees lc on lc.platform = 'complot'
             and (lc.name = p.name or lower(regexp_replace(coalesce(lc.folder, ''), '[^A-Za-z]', '', 'g')) = any(p.complot_folders)))
        select p.id, p.name, p.district, p.xplan_plans, p.platform, p.platform_note, p.site_url, p.captured_at, p.source_url,
               (select max(l.last_checked_at) from link l where l.pid = p.id) as last_checked_at,
               (select l.last_status from link l where l.pid = p.id order by l.last_checked_at desc nulls last limit 1) as last_status,
               (select count(*)::int from link l where l.pid = p.id) as sites,
               (select count(*)::int from local_notices n join link l on l.lcid = n.committee_id
                 where l.pid = p.id and n.publication_date >= current_date - 30) as notices_30d
          from planning_committees p order by p.district, p.name`);
      const unlinked = await c.query(`
        select lc.id, lc.site_id, lc.folder, lc.active, lc.last_checked_at, lc.last_status,
               (select count(*)::int from local_notices n where n.committee_id = lc.id and n.publication_date >= current_date - 30) as notices_30d
          from local_committees lc
         where lc.platform = 'complot' and lc.active and not exists (
               select 1 from planning_committees p where lc.name = p.name
                  or lower(regexp_replace(coalesce(lc.folder, ''), '[^A-Za-z]', '', 'g')) = any(p.complot_folders))
         order by lc.site_id`);
      return { items: items.rows, unlinked: unlinked.rows };
    }));

    r.get<{ Params: { number: string } }>('/api/plans/:number/features.geojson', (req) => asUser(req, async (c) => {
      const res = await c.query(`
        select json_build_object('type','FeatureCollection','features', coalesce(json_agg(json_build_object(
          'type','Feature','id', f.id, 'geometry', st_asgeojson(f.geom, 6)::json,
          'properties', json_build_object('layer', f.layer, 'name', f.mavat_name, 'cell', f.cell_num)) order by f.layer, f.id), '[]'::json)) as fc
          from plan_features f join plans p on p.id = f.plan_id where p.plan_number = $1 and f.geom is not null`, [req.params.number]);
      return res.rows[0].fc;
    }));

    r.get<{ Params: { number: string }; Querystring: { bands?: string } }>('/api/plans/:number/impacts', (req) => asUser(req, async (c) => {
      const bands = (req.query.bands ?? '').split(',').map(Number).filter((n) => n > 0 && n <= 2000).sort((a, b) => a - b);
      const useBands = bands.length ? bands : DEFAULT_BANDS;
      const max = useBands[useBands.length - 1]!;
      const p = await c.query<{ id: string; has_geom: boolean }>('select id, geom_itm is not null as has_geom from plans where plan_number = $1 limit 1', [req.params.number]);
      if (!p.rows[0]) throw new HttpError(404, 'תוכנית לא נמצאה');
      if (!p.rows[0].has_geom) return { bands: useBands, coverage: 'no_plan_geometry', items: [] };
      const coverage = await c.query<{ n: number }>(`
        select count(*)::int n from spatial_buildings b, plans p
         where p.id = $1 and st_dwithin(b.geom_itm, p.geom_itm, $2)`, [p.rows[0].id, max]);
      const layer = await c.query(`select s.id, s.name, s.license from sources s where exists (select 1 from spatial_buildings b where b.source_id = s.id)`);
      if (!layer.rowCount) return { bands: useBands, coverage: 'no_buildings_layer', items: [] };
      // Minimum distance to the plan boundary (not centroid), measured in EPSG:2039 metres.
      const items = await c.query(`
        select b.id, b.building_ref, b.public_address, b.parcel_reference, b.building_type, b.source_id, b.source_timestamp,
               round(st_distance(b.geom_itm, p.geom_itm)::numeric, 1) as distance_m,
               st_intersects(b.geom_itm, p.geom_itm) as overlaps_plan,
               st_x(st_pointonsurface(b.geom)) as lon, st_y(st_pointonsurface(b.geom)) as lat
          from spatial_buildings b, plans p
         where p.id = $1 and st_dwithin(b.geom_itm, p.geom_itm, $2)
         order by distance_m limit 500`, [p.rows[0].id, max]);
      return {
        bands: useBands,
        coverage: coverage.rows[0]!.n ? 'ok' : 'no_buildings_in_range',
        buildings_sources: layer.rows,
        disclaimer: 'הטווחים הם סינון מרחבי בלבד ואינם קביעה של פגיעה. כל השפעה היא "השפעה אפשרית" הדורשת בדיקה מקצועית.',
        items: items.rows.map((b) => ({ ...b, band_m: useBands.find((x) => Number(b.distance_m) <= x) })),
      };
    }));

    // Distance bands (buffers of the plan boundary, computed in metres in EPSG:2039) for the map.
    r.get<{ Params: { number: string }; Querystring: { bands?: string } }>('/api/plans/:number/bands.geojson', (req) => asUser(req, async (c) => {
      const bands = (req.query.bands ?? '').split(',').map(Number).filter((n) => n > 0 && n <= 2000);
      const res = await c.query(`
        select json_build_object('type','FeatureCollection','features', coalesce(json_agg(json_build_object(
          'type','Feature','properties', json_build_object('band_m', b),
          'geometry', st_asgeojson(st_transform(st_buffer(p.geom_itm, b, 16), 4326), 6)::json) order by b desc), '[]'::json)) fc
          from plans p, unnest($2::int[]) b where p.plan_number = $1 and p.geom_itm is not null`, [req.params.number, bands.length ? bands : DEFAULT_BANDS]);
      return res.rows[0].fc;
    }));

    r.get<{ Params: { number: string } }>('/api/plans/:number/documents', (req) => asUser(req, async (c) => {
      const d = await c.query(`select d.* from documents d join plans p on p.id = d.plan_id where p.plan_number = $1 order by d.published_at desc nulls last`, [req.params.number]);
      return { items: d.rows };
    }));

    const eventsQuery = z.object({
      type: z.string().max(200).optional(),
      district: z.string().max(40).optional(),
      municipality: z.string().max(80).optional(),
      significance: z.enum(['high', 'medium', 'low']).optional(),
      since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      q: z.string().max(100).optional(),
      cursor: z.coerce.number().int().min(0).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    });
    r.get('/api/events', (req) => asUser(req, async (c) => {
      const q = eventsQuery.parse(req.query);
      const where = ['true'];
      const args: unknown[] = [];
      const add = (sql: string, v: unknown) => { args.push(v); where.push(sql.replaceAll('$?', `$${args.length}`)); };
      if (q.type) add('e.event_type = any($?)', q.type.split(','));
      if (q.district) add('p.district = $?', q.district);
      if (q.municipality) add('p.municipality = $?', q.municipality);
      if (q.significance) add('e.significance = $?', q.significance);
      if (q.since) add('e.detected_at >= $?::date', q.since);
      if (q.q) add("(p.plan_number ilike $? || '%' or p.name ilike '%' || $? || '%')", q.q.replace(/[%_]/g, ''));
      if (q.cursor) add('e.id < $?', q.cursor);
      args.push(q.limit + 1);
      const rows = await c.query(`
        select e.id, e.event_type, e.title, e.detail, e.source_date, e.detected_at, e.significance, e.source_id,
               p.plan_number, p.name as plan_name, p.district, p.municipality, p.status, p.official_url, p.is_fixture,
               st_x(st_pointonsurface(p.geom)) as lon, st_y(st_pointonsurface(p.geom)) as lat
          from events e join plans p on p.id = e.plan_id
         where ${where.join(' and ')}
         order by e.id desc limit $${args.length}`, args);
      const more = rows.rows.length > q.limit;
      const items = rows.rows.slice(0, q.limit);
      return { items, next_cursor: more ? items[items.length - 1].id : null };
    }));

    r.get('/api/alerts', (req) => asUser(req, async (c) => {
      const a = await c.query(`
        select a.id, a.created_at, a.acknowledged_at, e.event_type, e.title, e.significance, p.plan_number, p.name as plan_name, p.municipality, w.name as watchlist
          from alerts a join events e on e.id = a.event_id join plans p on p.id = e.plan_id left join watchlists w on w.id = a.watchlist_id
         order by a.acknowledged_at nulls first, a.created_at desc limit 200`);
      return { items: a.rows, unread: a.rows.filter((x) => !x.acknowledged_at).length };
    }));

    r.post<{ Params: { id: string } }>('/api/alerts/:id/ack', (req) => asUser(req, async (c) => {
      const u = await c.query('update alerts set acknowledged_at = now(), acknowledged_by = auth.uid() where id = $1 and acknowledged_at is null returning id', [req.params.id]);
      return { ok: true, updated: u.rowCount };
    }));

    // ─────────── Watchlists ───────────
    const watchBody = z.object({
      name: z.string().min(1).max(80),
      rules: z.object({
        districts: z.array(z.string().max(40)).max(20).optional(),
        municipalities: z.array(z.string().max(80)).max(50).optional(),
        event_types: z.array(z.string().max(40)).max(10).optional(),
        min_significance: z.enum(['high', 'medium', 'low']).optional(),
        plan_numbers: z.array(z.string().max(80)).max(100).optional(),
      }),
    });
    r.get('/api/watchlists', (req) => asUser(req, async (c) => ({ items: (await c.query('select * from watchlists order by created_at')).rows })));
    r.post('/api/watchlists', (req) => asUser(req, async (c) => {
      const b = watchBody.parse(req.body);
      const ws = await workspaceOf(c);
      const w = await c.query('insert into watchlists (workspace_id, name, rules, created_by) values ($1, $2, $3, auth.uid()) returning *', [ws, b.name, JSON.stringify(b.rules)]);
      return w.rows[0];
    }));

    // ─────────── Cases ───────────
    r.get('/api/cases', (req) => asUser(req, async (c) => {
      const rows = await c.query(`
        select k.*, p.plan_number, p.name as plan_name, p.municipality,
               (select count(*) from case_tasks t where t.case_id = k.id and not t.done)::int as open_tasks
          from cases k join plans p on p.id = k.plan_id order by k.updated_at desc`);
      return { items: rows.rows };
    }));

    r.post('/api/cases', (req) => asUser(req, async (c) => {
      const b = z.object({ plan_number: z.string().min(1).max(80), title: z.string().min(1).max(200).optional() }).parse(req.body);
      const ws = await workspaceOf(c);
      const p = await c.query<{ id: string; name: string | null }>('select id, name from plans where plan_number = $1 limit 1', [b.plan_number]);
      if (!p.rows[0]) throw new HttpError(404, 'תוכנית לא נמצאה');
      const k = await c.query(`insert into cases (workspace_id, plan_id, title, owner_user_id, created_by) values ($1, $2, $3, auth.uid(), auth.uid()) returning *`,
        [ws, p.rows[0].id, b.title ?? `תיק: ${p.rows[0].name ?? b.plan_number}`]);
      const defaults = ['אימות מועד ההתנגדות מול הפרסום הרשמי (רשומות / עיתונות)', 'הורדת תקנון ותשריט ממבא"ת ובדיקת מצב מאושר מול מוצע', 'בחינת השפעות אפשריות על מבנים סמוכים', 'העברה לבדיקת בעל מקצוע מוסמך'];
      for (const t of defaults) await c.query('insert into case_tasks (case_id, workspace_id, title) values ($1, $2, $3)', [k.rows[0].id, ws, t]);
      await c.query('insert into case_status_changes (case_id, workspace_id, from_status, to_status, reason, changed_by) values ($1, $2, null, $3, $4, auth.uid())', [k.rows[0].id, ws, k.rows[0].status, 'התיק נפתח']);
      await c.query('insert into audit_events (workspace_id, actor, action, object_ref) values ($1, auth.uid(), $2, $3)', [ws, 'case.create', `case:${k.rows[0].id}`]);
      return k.rows[0];
    }));

    r.get<{ Params: { id: string } }>('/api/cases/:id', (req) => asUser(req, async (c) => {
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new HttpError(404, 'תיק לא נמצא');
      const k = await c.query('select k.*, p.plan_number, p.name as plan_name, p.official_url from cases k join plans p on p.id = k.plan_id where k.id = $1', [req.params.id]);
      if (!k.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
      const [tasks, notes, contacts, history, objections] = await Promise.all([
        c.query('select * from case_tasks where case_id = $1 order by created_at', [req.params.id]),
        c.query('select * from case_notes where case_id = $1 order by created_at desc', [req.params.id]),
        c.query('select * from case_contacts where case_id = $1 order by created_at', [req.params.id]),
        c.query('select id, from_status, to_status, reason, changed_at from case_status_changes where case_id = $1 order by changed_at desc, id', [req.params.id]),
        c.query('select id, filed_by, filer_label, filed_on, source_url, note, created_at from case_objections where case_id = $1 order by coalesce(filed_on, created_at::date) desc', [req.params.id]),
      ]);
      return { case: k.rows[0], tasks: tasks.rows, notes: notes.rows, contacts: contacts.rows, status_history: history.rows, objections: objections.rows };
    }));

    r.patch<{ Params: { id: string } }>('/api/cases/:id', (req) => asUser(req, async (c) => {
      if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new HttpError(404, 'תיק לא נמצא');
      const b = z.object({
        title: z.string().min(1).max(200).optional(),
        status: z.enum(CASE_STATUSES).optional(),
        status_reason: z.string().trim().max(500).optional(),
        professional_review_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      }).parse(req.body);
      const before = await c.query<{ status: string; workspace_id: string }>('select status, workspace_id from cases where id = $1 for update', [req.params.id]);
      if (!before.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
      const statusChanged = b.status !== undefined && b.status !== before.rows[0].status;
      const k = await c.query(`update cases set title = coalesce($2, title), status = coalesce($3, status),
          status_changed_at = case when $6::boolean then now() else status_changed_at end,
          professional_review_due = case when $4::boolean then $5::date else professional_review_due end, updated_at = now()
        where id = $1 returning *`,
        [req.params.id, b.title ?? null, b.status ?? null, b.professional_review_due !== undefined, b.professional_review_due ?? null, statusChanged]);
      if (statusChanged) {
        await c.query('insert into case_status_changes (case_id, workspace_id, from_status, to_status, reason, changed_by) values ($1, $2, $3, $4, $5, auth.uid())',
          [req.params.id, before.rows[0].workspace_id, before.rows[0].status, b.status, b.status_reason || null]);
      }
      await c.query('insert into audit_events (workspace_id, actor, action, object_ref) values ($1, auth.uid(), $2, $3)',
        [k.rows[0].workspace_id, statusChanged ? 'case.status' : 'case.update', `case:${req.params.id}`]);
      return k.rows[0];
    }));

    r.post<{ Params: { id: string } }>('/api/cases/:id/tasks', (req) => asUser(req, async (c) => {
      const b = z.object({ title: z.string().min(1).max(300), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body);
      const k = await c.query<{ workspace_id: string }>('select workspace_id from cases where id = $1', [req.params.id]);
      if (!k.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
      return (await c.query('insert into case_tasks (case_id, workspace_id, title, due_date) values ($1, $2, $3, $4) returning *', [req.params.id, k.rows[0].workspace_id, b.title, b.due_date ?? null])).rows[0];
    }));

    r.patch<{ Params: { id: string; taskId: string } }>('/api/cases/:id/tasks/:taskId', (req) => asUser(req, async (c) => {
      const b = z.object({ done: z.boolean() }).parse(req.body);
      const t = await c.query('update case_tasks set done = $3 where id = $2 and case_id = $1 returning *', [req.params.id, req.params.taskId, b.done]);
      if (!t.rows[0]) throw new HttpError(404, 'משימה לא נמצאה');
      return t.rows[0];
    }));

    r.post<{ Params: { id: string } }>('/api/cases/:id/notes', (req) => asUser(req, async (c) => {
      const b = z.object({ kind: z.enum(['note', 'call', 'meeting', 'draft_letter']).default('note'), body: z.string().min(1).max(20000) }).parse(req.body);
      const k = await c.query<{ workspace_id: string }>('select workspace_id from cases where id = $1', [req.params.id]);
      if (!k.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
      return (await c.query('insert into case_notes (case_id, workspace_id, kind, body, author) values ($1, $2, $3, $4, auth.uid()) returning *', [req.params.id, k.rows[0].workspace_id, b.kind, b.body])).rows[0];
    }));

    r.post<{ Params: { id: string } }>('/api/cases/:id/export', async (req, reply) => {
      const html = await asUser(req, async (c) => {
        const k = await c.query('select k.*, p.plan_number from cases k join plans p on p.id = k.plan_id where k.id = $1', [req.params.id]);
        if (!k.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
        const plan = await c.query(`select p.*, s.name as source_name, s.license, s.attribution from plans p join sources s on s.id = p.source_id where p.id = $1`, [k.rows[0].plan_id]);
        const [facts, deadlines, events, tasks, notes, statusHistory] = await Promise.all([
          c.query('select * from extracted_facts where plan_id = $1 order by state, field', [k.rows[0].plan_id]),
          c.query('select * from objection_deadlines where plan_id = $1', [k.rows[0].plan_id]),
          c.query('select * from events where plan_id = $1 order by detected_at', [k.rows[0].plan_id]),
          c.query('select * from case_tasks where case_id = $1 order by created_at', [req.params.id]),
          c.query("select kind, body, created_at from case_notes where case_id = $1 order by created_at", [req.params.id]),
          c.query('select from_status, to_status, reason, changed_at from case_status_changes where case_id = $1 order by changed_at, id', [req.params.id]),
        ]);
        await c.query('insert into audit_events (workspace_id, actor, action, object_ref) values ($1, auth.uid(), $2, $3)', [k.rows[0].workspace_id, 'case.export', `case:${req.params.id}`]);
        return renderCaseReport({ kase: k.rows[0], plan: plan.rows[0], facts: facts.rows, deadlines: deadlines.rows, events: events.rows, tasks: tasks.rows, notes: notes.rows, statusHistory: statusHistory.rows });
      });
      return reply.type('text/html; charset=utf-8').header('Content-Disposition', `attachment; filename="planguard-case-${req.params.id.slice(0, 8)}.html"`).send(html);
    });

    r.get('/api/health/sources', (req) => asUser(req, async (c) => {
      const s = await c.query(`
        select s.id, s.name, s.base_url, s.license, s.attribution, s.coverage_note, s.enabled,
               sc.last_success_at, sc.last_attempt_at, sc.last_error, sc.cursor_value,
               (select count(*) from plans p where p.source_id = s.id)::int as plans_stored,
               (select json_agg(r order by r.started_at desc) from (
                  select id, trigger, status, started_at, finished_at, items_seen, items_new, items_changed, items_unchanged,
                         events_created, duplicates_skipped, jsonb_array_length(errors) as error_count
                    from scan_runs where source_id = s.id order by started_at desc limit 10) r) as recent_runs,
               (select json_agg(x order by x.n desc) from (select district, count(*)::int n from plans where source_id = s.id group by district) x) as by_district
          from sources s left join source_cursors sc on sc.source_id = s.id order by s.id`);
      return { items: s.rows };
    }));
  });

  // ─────────── Scheduler only ───────────
  // Called hourly by the scheduler (Supabase Cron / host cron). It starts the daily run only at the
  // configured Israeli local hour (DST-safe), returns 202 at once and scans in the background.
  // The deterministic run key (source + Israeli date) makes a second trigger on the same day a no-op.
  let running: Promise<unknown> | null = null;
  // Starts the daily run when it is the configured Israeli hour (or forced). Used by the scheduler endpoint and by the
  // server's own timer, so the daily scan does not depend on an external cron. The run key makes repeats no-ops.
  const startDailyRun = (force = false): { started: boolean; reason?: string } => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const scanHour = Number(process.env.SCAN_LOCAL_HOUR ?? 6);
    if (!force && hour !== scanHour) return { started: false, reason: `outside scan hour (${scanHour}:00 Asia/Jerusalem)` };
    if (running) return { started: false, reason: 'already running' };
    running = runScan({ trigger: 'schedule', log: (m) => app.log.info(m) })
      .then(async (r) => {
        if (r.status === 'failed' || r.status === 'skipped') return;
        // Then read what the updated plans themselves mark (land uses, buildings to demolish, ...). Overlap of 3 days.
        const d = new Date(`${israelDate()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - 3);
        await syncPlanFeatures({ since: d.toISOString().slice(0, 10), relevantFrom: relevantFrom(), log: (m) => app.log.info(m) });
        if (aiAutoEnabled()) await analyzePendingPlans({ relevantFrom: relevantFrom(), limit: 60, log: (m) => app.log.info(m) });
        // Declared urban renewal complexes: a small open table, read once a week.
        await syncRenewal({ log: (m) => app.log.info(m) });
        // The list of all planning committees (for the coverage screen), weekly.
        await syncPlanningCommittees({ log: (m) => app.log.info(m) });
        // Local committees' own notices (הקלה, שימוש חורג, deposits): last two weeks, slowly, one committee at a time.
        const f = new Date(`${israelDate()}T12:00:00Z`); f.setUTCDate(f.getUTCDate() - 14);
        if (relayEnabled()) app.log.info('local notices: read by the relay in Israel (06:40)');
        else await syncLocalNotices({ from: f.toISOString().slice(0, 10), to: israelDate(), log: (m) => app.log.info(m) });
      })
      .catch((e) => app.log.error(e))
      .finally(() => { running = null; });
    return { started: true };
  };
  app.decorate('startDailyRun', startDailyRun);
  // Relay in Israel: the committees' service doesn't answer servers abroad, so a small Israeli server fetches the
  // public pages we list here and posts them back. Parsing, checks and storage stay here.
  // The relay asks every 15 minutes; it gets work once a day (from 06:30 Israel time) or when a member asked
  // for a fresh read on the committees screen. Otherwise the list is empty and the relay exits.
  app.get('/api/internal/relay/local-jobs', { preHandler: requireRelay }, async () => {
    const to = israelDate();
    const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    const readToday = await withService(async (c) => (await c.query<{ n: number }>(
      `select count(*)::int n from local_committees where active and last_status in ('ok','empty')
          and (last_checked_at at time zone 'Asia/Jerusalem')::date = $1::date`, [to])).rows[0]!.n);
    const requested = relayState.requestedAt > relayState.startedAt;
    // After a stop (block, rate limit or unexpected page) wait for the next day unless a member asks again.
    if (!requested && (readToday > 0 || hm < '06:30' || relayState.blockedDay === to)) return { from: to, to, delay_ms: LOCAL_DELAY_MS, jobs: [] };
    relayState.startedAt = Date.now();
    const hasRead = await withService(async (c) => (await c.query<{ n: number }>("select count(*)::int n from local_committees where active and last_status in ('ok','empty')")).rows[0]!.n);
    const f = new Date(`${to}T12:00:00Z`); f.setUTCDate(f.getUTCDate() - (hasRead ? 14 : 30));
    const from = f.toISOString().slice(0, 10);
    return { from, to, delay_ms: LOCAL_DELAY_MS, jobs: await planLocalJobs(from, to, RELAY_DISCOVER) };
  });
  app.post('/api/internal/relay/local-result', { preHandler: requireRelay, bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const b = z.object({ site_id: z.number().int().min(1).max(MAX_SITE_ID), status: z.number().int().min(0).max(999),
      html: z.string().max(4_500_000).nullable().optional(), error: z.string().max(500).nullable().optional() }).parse(req.body);
    try {
      const out = await ingestRelayedHtml(b.site_id, b.html ?? null, b.status, b.error ?? undefined);
      req.log.info(`local notices (relay): site ${b.site_id} → ${out.stored} new${out.discovered ? ', new committee' : ''}`);
      return { stored: out.stored, stop: false };
    } catch (e) {
      if (e instanceof SourceUnavailableError) {
        // What came back, for diagnosis: status, size and the start of the page as plain text (public page, no personal data).
        const head = (b.html ?? '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
        req.log.info(`local notices (relay): stopped at site ${b.site_id}, ${e.message} · HTTP ${b.status} · ${(b.html ?? '').length} chars · "${head}"`);
        relayState.blockedDay = israelDate();
        return { stored: 0, stop: true, reason: e.message };
      }
      throw e;
    }
  });
  // The relay's own files (public, no secrets): install script and the relay program.
  for (const name of ['setup.sh', 'complot-relay.mjs']) {
    app.get(`/relay/${name}`, async (_req, reply) => reply.type('text/plain; charset=utf-8')
      .send(await readFile(new URL(`../../relay/${name}`, import.meta.url))));
  }

  app.post<{ Querystring: { force?: string } }>('/api/internal/scan', { preHandler: requireScheduler }, async (req, reply) => {
    const r = startDailyRun(req.query.force === '1');
    return reply.code(r.started || r.reason === 'already running' ? 202 : 200).send(r);
  });

  return app;
}

export { withService };
// Unknown committee site ids probed per relay run, 20 s apart: the next run checks every remaining id once
// (about two hours, stopping at the first block), so cities like Ashdod and Ashkelon are found now. After that
// no unknown ids remain and a run reads only the known committees.
const RELAY_DISCOVER = MAX_SITE_ID;
const relayState = { requestedAt: 0, startedAt: 0, blockedDay: '' };
export const relayEnabled = () => (process.env.RELAY_TOKEN ?? '').length >= 32;

declare module 'fastify' {
  interface FastifyInstance { startDailyRun: (force?: boolean) => { started: boolean; reason?: string } }
}
