// Member routes added for early warning, plan context, timeline, known objections, the objection package,
// renewal complexes, the digest and the calendar file. Registered inside the authenticated scope of app.ts.
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { israelDate } from '../lib/time.ts';
import { caseStatusLabel, ACTIVE_CASE_STATUSES } from '../lib/caseStatus.ts';
import { HttpError, asUser, workspaceOf } from './common.ts';
import { buildTimeline } from './timeline.ts';
import { renderObjectionPackage } from './objectionPackage.ts';
import { buildIcs, type CalendarItem } from './ics.ts';
import { getPlanContext } from '../worker/context.ts';
import { RENEWAL_DATASET_URL, isUpcomingRenewal } from '../sources/renewal.ts';
import { buildEvidence } from '../ai/objections.ts';
import { isObjectionStage, isDepositApproaching } from '../worker/detect.ts';

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
const PLAN_BY_NUMBER = 'select id, plan_number, name, status, stage, official_url, municipality from plans where plan_number = $1 order by source_id limit 1';

export function registerExtras(r: FastifyInstance, opts: { relevantSql: (alias?: string) => string }) {
  // ── What else applies at the plan's location (public layers of the planning map service) + declared renewal complexes.
  r.get<{ Params: { number: string }; Querystring: { refresh?: string } }>('/api/plans/:number/context', async (req) => {
    const plan = await asUser(req, async (c) => (await c.query<{ id: number; plan_number: string }>(PLAN_BY_NUMBER, [req.params.number])).rows[0]);
    if (!plan) throw new HttpError(404, 'תוכנית לא נמצאה');
    const ctx = await getPlanContext(plan.id, { force: req.query.refresh === '1' }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    const renewal = await asUser(req, async (c) => (await c.query(
      `select complex_no, city, name, status, track, declared_on, units_existing, units_proposed, plan_number, plan_url, map_url, fetched_at, is_fixture
         from renewal_complexes where plan_key = regexp_replace($1, '\\s', '', 'g') order by complex_no`,
      [plan.plan_number])).rows);
    return {
      context: ctx, renewal, renewal_source: RENEWAL_DATASET_URL,
      disclaimer: 'שכבות ציבוריות של מנהל התכנון. מה שמופיע כאן הוא מה שהמפה מראה במקום, לא קביעה של השפעה או פגיעה.',
    };
  });

  // ── One timeline for the plan, with the member's case steps when there is a case.
  r.get<{ Params: { number: string } }>('/api/plans/:number/timeline', (req) => asUser(req, async (c) => {
    const p = (await c.query<any>(PLAN_BY_NUMBER, [req.params.number])).rows[0];
    if (!p) throw new HttpError(404, 'תוכנית לא נמצאה');
    const [version, deadlines, events, notices, kase] = await Promise.all([
      c.query('select fields_json from plan_versions where plan_id = $1 order by captured_at desc, id desc limit 1', [p.id]),
      c.query('select deadline, verification_state, source_field, checked_at from objection_deadlines where plan_id = $1', [p.id]),
      c.query('select event_type, title, source_date, detected_at from events where plan_id = $1 order by detected_at', [p.id]),
      c.query(`select n.publication_date, n.doc_type, n.description, n.pdf_url, coalesce(k.name, k.folder) as committee
                 from local_notices n join local_committees k on k.id = n.committee_id where n.plan_id = $1`, [p.id]),
      c.query('select id from cases where plan_id = $1 order by created_at limit 1', [p.id]),
    ]);
    const caseId = kase.rows[0]?.id as string | undefined;
    const [history, objections] = caseId ? await Promise.all([
      c.query('select changed_at, to_status, reason from case_status_changes where case_id = $1 order by changed_at', [caseId]),
      c.query('select filed_on, created_at, filed_by, filer_label, source_url, note from case_objections where case_id = $1', [caseId]),
    ]) : [{ rows: [] }, { rows: [] }];
    const steps = buildTimeline({
      today: israelDate(), plan: p, dates: (version.rows[0]?.fields_json as any)?.dates ?? {}, deadlines: deadlines.rows, events: events.rows,
      notices: notices.rows, caseHistory: history.rows.map((h: any) => ({ changed_at: h.changed_at, to_status_he: caseStatusLabel(h.to_status), reason: h.reason })),
      objections: objections.rows,
    });
    return { steps, case_id: caseId ?? null };
  }));

  // ── Objections: the stage from the source + what the members recorded. The list of filed objections itself is on the
  //    plan's page in the planning portal, which is protected and not read automatically.
  r.get<{ Params: { number: string } }>('/api/plans/:number/objections', (req) => asUser(req, async (c) => {
    const p = (await c.query<any>(PLAN_BY_NUMBER, [req.params.number])).rows[0];
    if (!p) throw new HttpError(404, 'תוכנית לא נמצאה');
    const rec = await c.query(`select o.id, o.case_id, o.filed_by, o.filer_label, o.filed_on, o.source_url, o.note, o.created_at
                                 from case_objections o join cases k on k.id = o.case_id where k.plan_id = $1 order by coalesce(o.filed_on, o.created_at::date) desc`, [p.id]);
    const stageEvent = await c.query(`select detected_at, source_date from events where plan_id = $1 and event_type = 'objections_stage' order by detected_at desc limit 1`, [p.id]);
    return {
      stage: { objections_stage: isObjectionStage(p), deposit_approaching: isDepositApproaching(p), status: p.status, stage: p.stage, since: stageEvent.rows[0]?.detected_at ?? null },
      recorded: rec.rows, portal_url: p.official_url,
      note: 'רשימת ההתנגדויות שהוגשו מופיעה בעמוד התוכנית במבא"ת. המערכת לא קוראת אותה אוטומטית, כי האתר מוגן. מה שמופיע כאן: השלב לפי המאגר הפתוח, ומה שרשמתם בתיק.',
    };
  }));

  const objectionBody = z.object({
    filed_by: z.enum(['us', 'other']),
    filer_label: z.string().trim().max(120).optional().nullable(),
    filed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
    source_url: z.string().trim().max(500).regex(/^https:\/\//, 'קישור חייב להתחיל ב-https://').optional().nullable().or(z.literal('')),
    note: z.string().trim().max(1000).optional().nullable(),
  });
  r.post<{ Params: { id: string } }>('/api/cases/:id/objections', (req) => asUser(req, async (c) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'תיק לא נמצא');
    const b = objectionBody.parse(req.body);
    const ws = await workspaceOf(c);
    const k = await c.query('select id from cases where id = $1', [req.params.id]);
    if (!k.rowCount) throw new HttpError(404, 'תיק לא נמצא');
    const row = await c.query(
      `insert into case_objections (case_id, workspace_id, filed_by, filer_label, filed_on, source_url, note, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, auth.uid()) returning *`,
      [req.params.id, ws, b.filed_by, b.filed_by === 'us' ? null : (b.filer_label || null), b.filed_on ?? null, b.source_url || null, b.note || null]);
    await c.query('insert into audit_events (workspace_id, actor, action, object_ref) values ($1, auth.uid(), $2, $3)', [ws, 'case.objection.add', `case:${req.params.id}`]);
    return row.rows[0];
  }));
  r.delete<{ Params: { id: string; oid: string } }>('/api/cases/:id/objections/:oid', (req) => asUser(req, async (c) => {
    if (!isUuid(req.params.id) || !isUuid(req.params.oid)) throw new HttpError(404, 'לא נמצא');
    const d = await c.query('delete from case_objections where id = $1 and case_id = $2 returning id', [req.params.oid, req.params.id]);
    if (!d.rowCount) throw new HttpError(404, 'לא נמצא');
    return { ok: true };
  }));

  // ── Objection package (A4 HTML; saved as PDF in the browser). A draft to file yourself; nothing is filed from here.
  r.get<{ Params: { id: string } }>('/api/cases/:id/objection-package', async (req, reply) => {
    if (!isUuid(req.params.id)) throw new HttpError(404, 'תיק לא נמצא');
    const out = await asUser(req, async (c) => {
      const k = await c.query('select * from cases where id = $1', [req.params.id]);
      if (!k.rows[0]) throw new HttpError(404, 'תיק לא נמצא');
      const planId = k.rows[0].plan_id;
      const p = await c.query('select id, plan_number, name, municipality, committee, status, stage, authority_level, official_url, last_publication_date from plans where id = $1', [planId]);
      const [deadlines, analysis, documents, objections] = await Promise.all([
        c.query('select deadline, verification_state, checked_at from objection_deadlines where plan_id = $1 order by deadline desc', [planId]),
        c.query("select status, result, created_at from plan_ai_analyses where plan_id = $1 and status = 'succeeded' order by created_at desc limit 1", [planId]),
        c.query("select id, doc_type from documents where plan_id = $1", [planId]),
        c.query('select filed_by, filer_label, filed_on, source_url, note from case_objections where case_id = $1 order by created_at', [req.params.id]),
      ]);
      const built = await buildEvidence(c, planId);
      const ws = await workspaceOf(c);
      await c.query('insert into audit_events (workspace_id, actor, action, object_ref) values ($1, auth.uid(), $2, $3)', [ws, 'case.objection_package', `case:${req.params.id}`]);
      return { kase: k.rows[0], plan: p.rows[0], deadlines: deadlines.rows, analysis: analysis.rows[0] ?? null, documents: documents.rows, objections: objections.rows,
               evidence: built?.evidence ?? [], legal: built?.legal ?? [] };
    });
    const html = renderObjectionPackage({ ...out, evidence: out.evidence.map((e) => ({ id: e.id, label: e.label, source: e.source })), today: israelDate() });
    return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(html);
  });

  // ── Declared urban renewal complexes (by city; "upcoming" = no approved plan yet).
  r.get<{ Querystring: { city?: string; upcoming?: string } }>('/api/renewal', (req) => asUser(req, async (c) => {
    const args: unknown[] = [];
    const where = ['true'];
    if (req.query.city) { args.push(req.query.city.slice(0, 80)); where.push(`x.city = $${args.length}`); }
    if (req.query.upcoming === '1') where.push(`x.status ~ '(תכנון ראשוני|תכנון סטטוטורי)'`);
    const items = await c.query(`
      select x.complex_no, x.city, x.city_code, x.name, x.units_existing, x.units_added, x.units_proposed, x.declared_on, x.plan_number, x.plan_url,
             x.map_url, x.track, x.status, x.in_execution, x.source_url, x.fetched_at, x.is_fixture, p.plan_number as linked_plan, p.status as linked_plan_status
        from renewal_complexes x
        left join lateral (select plan_number, status from plans p where p.plan_key = x.plan_key limit 1) p on true
       where ${where.join(' and ')} order by x.declared_on desc nulls last, x.complex_no desc limit 500`, args);
    const cities = await c.query(`select city as v, count(*)::int n, count(*) filter (where status ~ '(תכנון ראשוני|תכנון סטטוטורי)')::int as upcoming
                                    from renewal_complexes where city is not null group by 1 order by 1`);
    const src = await c.query(`select last_success_at, last_error from source_cursors where source_id = 'renewal'`);
    return { items: items.rows.map((x: any) => ({ ...x, upcoming: isUpcomingRenewal(x.status) })), cities: cities.rows, source: { url: RENEWAL_DATASET_URL, ...(src.rows[0] ?? {}) } };
  }));

  // ── Digest: what is new since a date, and an explicit "nothing new, sources checked at X" when there is nothing.
  r.get<{ Querystring: { since?: string } }>('/api/digest', (req) => asUser(req, async (c) => {
    const def = new Date(Date.now() - 7 * 864e5).toISOString();
    const raw = req.query.since && !Number.isNaN(Date.parse(req.query.since)) ? req.query.since : def;
    const since = new Date(Math.max(Date.parse(raw), Date.now() - 31 * 864e5)).toISOString();
    const rel = opts.relevantSql('p');
    const [byType, highlights, watch, deadlines, sources, local] = await Promise.all([
      c.query(`select e.event_type, count(*)::int n from events e join plans p on p.id = e.plan_id
                where e.detected_at >= $1 and ${rel} group by 1`, [since]),
      c.query(`select e.id, e.event_type, e.title, e.detected_at, e.significance, p.plan_number, p.name as plan_name, p.municipality, p.is_fixture
                 from events e join plans p on p.id = e.plan_id
                where e.detected_at >= $1 and e.event_type in ('deposit_approaching','deposited','objections_stage','objection_deadline_published') and ${rel}
                order by e.detected_at desc limit 12`, [since]),
      c.query(`select w.id, w.name, count(a.id) filter (where a.created_at >= $1)::int as new_alerts, count(a.id) filter (where a.acknowledged_at is null)::int as unread
                 from watchlists w left join alerts a on a.watchlist_id = w.id where w.active group by w.id, w.name order by w.name`, [since]),
      c.query(`select k.id, k.title, p.plan_number, d.deadline, d.verification_state
                 from cases k join plans p on p.id = k.plan_id
                 join lateral (select deadline, verification_state from objection_deadlines od where od.plan_id = p.id and od.deadline >= (now() at time zone 'Asia/Jerusalem')::date order by deadline limit 1) d on true
                where k.status = any($1::text[]) and d.deadline <= (now() at time zone 'Asia/Jerusalem')::date + 14 order by d.deadline`, [ACTIVE_CASE_STATUSES]),
      c.query(`select s.id, s.name, sc.last_success_at, sc.last_error from sources s left join source_cursors sc on sc.source_id = s.id where s.enabled order by s.id`),
      c.query(`select max(last_checked_at) as last_checked_at, count(*) filter (where active)::int as active, count(*) filter (where last_status = 'blocked')::int as blocked from local_committees`),
    ]);
    const counts = Object.fromEntries(byType.rows.map((x: any) => [x.event_type, x.n]));
    const total = byType.rows.reduce((s: number, x: any) => s + x.n, 0);
    return { since, generated_at: new Date().toISOString(), total, counts, highlights: highlights.rows, watchlists: watch.rows, deadlines_soon: deadlines.rows, sources: sources.rows, local: local.rows[0] };
  }));

  // ── Calendar file with the members' dates (download; calendar apps import it).
  r.get('/api/calendar.ics', async (req, reply) => {
    const items = await asUser(req, async (c) => {
      const rows = await c.query(`
        select k.id as case_id, k.title, p.plan_number, p.official_url, p.status, p.last_publication_date, k.professional_review_due,
               (select json_build_object('deadline', d.deadline, 'state', d.verification_state) from objection_deadlines d
                 where d.plan_id = p.id and d.deadline >= (now() at time zone 'Asia/Jerusalem')::date - 1 order by d.deadline limit 1) as dl,
               (select coalesce(json_agg(json_build_object('id', t.id, 'title', t.title, 'due', t.due_date)), '[]'::json) from case_tasks t
                 where t.case_id = k.id and not t.done and t.due_date is not null) as tasks
          from cases k join plans p on p.id = k.plan_id where k.status <> all($1::text[])`, [['handled', 'not_relevant']]);
      const out: CalendarItem[] = [];
      const today = israelDate();
      for (const k of rows.rows as any[]) {
        const dl = k.dl?.deadline ? String(k.dl.deadline).slice(0, 10) : null;
        if (dl) {
          const verified = k.dl.state === 'verified';
          out.push({ uid: `deadline-${k.case_id}-${dl}`, date: dl, url: k.official_url,
            title: `אחרון להתנגדות: ${k.plan_number}${verified ? '' : ' (דרוש אימות)'}`,
            description: `${k.title}\nלפי מאגר התוכניות של מנהל התכנון.${verified ? ' אומת מול הפרסום הרשמי.' : ' דרוש אימות מול ההודעה הרשמית על ההפקדה.'}` });
        } else if (k.last_publication_date && /הפקדה/.test(k.status ?? '') && !/במילוי תנאים/.test(k.status ?? '')) {
          const est = new Date(Date.parse(`${String(k.last_publication_date).slice(0, 10)}T12:00:00Z`) + 60 * 864e5).toISOString().slice(0, 10);
          if (est >= today) out.push({ uid: `estimate-${k.case_id}-${est}`, date: est, url: k.official_url,
            title: `הערכה: אחרון להתנגדות ${k.plan_number} (דרוש אימות)`,
            description: `${k.title}\nהערכה בלבד: 60 יום מהפרסום האחרון. המקור לא מציין מועד. דרוש אימות מול ההודעה הרשמית.` });
        }
        if (k.professional_review_due) out.push({ uid: `review-${k.case_id}`, date: String(k.professional_review_due).slice(0, 10), title: `תשובה מבעל מקצוע: ${k.plan_number}`, description: k.title, url: k.official_url });
        for (const t of k.tasks ?? []) out.push({ uid: `task-${t.id}`, date: String(t.due).slice(0, 10), title: `משימה: ${t.title}`, description: `${k.title} · ${k.plan_number}`, url: k.official_url });
      }
      return out;
    });
    return reply.type('text/calendar; charset=utf-8').header('Content-Disposition', 'attachment; filename="planguard-dates.ics"').header('Cache-Control', 'no-store').send(buildIcs(items));
  });

}
