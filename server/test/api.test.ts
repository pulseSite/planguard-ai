import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { resetTestDb, sql, fixtureFeature, fakeFetch } from './helpers.ts';

resetTestDb('planguard_test_api');
process.env.SUPABASE_JWT_SECRET = 'test-secret-test-secret-test-secret-123';
process.env.SCHEDULER_TOKEN = 'x'.repeat(40);
process.env.RELAY_TOKEN = 'r'.repeat(40);
process.env.LOG_LEVEL = 'silent';
const { buildApp } = await import('../src/api/app.ts');
const { runScan } = await import('../src/worker/scan.ts');
const { closePool } = await import('../src/lib/db.ts');

const app = await buildApp();
const tok = (sub: string) => new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setSubject(sub)
  .setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
const call = async (method: string, url: string, token?: string, body?: unknown) => {
  const r = await app.inject({ method: method as any, url, headers: token ? { authorization: `Bearer ${token}` } : {}, payload: body as any });
  return { status: r.statusCode, json: () => r.json(), body: r.body };
};

let A = '', B = '', OUT = '';
let tA = '', tB = '', tOut = '';
beforeAll(async () => {
  [A, B, OUT] = (await sql<{ id: string }>("insert into auth.users (email) values ('a@x.test'), ('b@x.test'), ('out@x.test') returning id")).map((r) => r.id) as [string, string, string];
  const [wa, wb] = (await sql<{ id: string }>("insert into workspaces (name) values ('A'), ('B') returning id")).map((r) => r.id);
  await sql("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'owner'), ($3, $4, 'owner')", [A, wa, B, wb]);
  [tA, tB, tOut] = await Promise.all([tok(A), tok(B), tok(OUT)]);
  await runScan({ trigger: 'test', where: '1=1', isFixture: true, fetchImpl: fakeFetch([
    fixtureFeature(),
    fixtureFeature({ objectid: 5, pl_number: 'תמל/ 9/ 1', pl_name: 'תוכנית עם לוכסן (fixture)' }),
  ]) });
});
afterAll(async () => { await app.close(); await closePool(); });

describe('auth & RLS', () => {
  it('rejects requests without a token', async () => {
    expect((await call('GET', '/api/plans')).status).toBe(401);
  });
  it('rejects a forged token', async () => {
    const bad = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(A).setAudience('authenticated').sign(new TextEncoder().encode('wrong-secret-wrong-secret-wrong'));
    expect((await call('GET', '/api/plans', bad)).status).toBe(401);
  });
  it('a valid but uninvited user is refused', async () => {
    expect((await call('GET', '/api/me', tOut)).status).toBe(403);
    expect((await call('GET', '/api/plans', tOut)).status).toBe(403);
    expect((await call('GET', '/api/events', tOut)).status).toBe(403);
  });
  it('RLS alone hides data from non-members and anon (database level, without the API)', async () => {
    const pg = (await import('pg')).default;
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const countAs = async (sub: string, table: string) => {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub })]);
      const n = (await c.query(`select count(*)::int n from ${table}`)).rows[0].n;
      await c.query('rollback');
      return n;
    };
    expect(await countAs(OUT, 'plans')).toBe(0);
    expect(await countAs(OUT, 'events')).toBe(0);
    expect(await countAs(A, 'plans')).toBe(2);
    // a member cannot write public planning data
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: A })]);
    await expect(c.query("update plans set name = 'x'")).rejects.toThrow(/permission denied/);
    await c.query('rollback');
    await c.query('begin'); await c.query('set local role anon');
    await expect(c.query('select * from plans')).rejects.toThrow(/permission denied/);
    await c.query('rollback');
    await c.end();
  });
  it('members read plans; plan numbers with slashes work', async () => {
    const r = await call('GET', '/api/plans', tA);
    expect(r.status).toBe(200);
    expect(r.json().items).toHaveLength(2);
    const p = await call('GET', `/api/plans/${encodeURIComponent('תמל/ 9/ 1')}`, tA);
    expect(p.status).toBe(200);
    expect(p.json().plan.name).toContain('לוכסן');
  });
  it('cases are isolated per workspace', async () => {
    const created = await call('POST', '/api/cases', tA, { plan_number: 'FIXTURE-001' });
    expect(created.status).toBe(200);
    const id = created.json().id;
    expect((await call('GET', '/api/cases', tA)).json().items).toHaveLength(1);
    expect((await call('GET', '/api/cases', tB)).json().items).toHaveLength(0);
    expect((await call('GET', `/api/cases/${id}`, tB)).status).toBe(404);
    expect((await call('PATCH', `/api/cases/${id}`, tB, { status: 'handled' })).status).toBe(404);
    expect(created.json().status).toBe('new');
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'learning' })).json().status).toBe('learning');
    const exp = await call('POST', `/api/cases/${id}/export`, tA);
    expect(exp.status).toBe(200);
    expect(exp.body).toContain('dir="rtl"');
    expect(exp.body).toContain('FIXTURE-001');
    expect(exp.body).toContain('סטטוס תיק: בלימוד');
  });
  it('case status changes are validated, recorded with their reason and counted', async () => {
    const id = (await call('GET', '/api/cases', tA)).json().items[0].id;
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'closed' })).status).toBe(400);
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'with_professional', status_reason: 'נשלח לעורך הדין' })).status).toBe(200);
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'with_professional' })).status).toBe(200); // same status: no new row
    expect((await call('GET', '/api/stats', tA)).json().active_cases).toBe(1);
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'not_relevant', status_reason: 'רחוק מהנכס' })).json().status).toBe('not_relevant');
    expect((await call('GET', '/api/stats', tA)).json().active_cases).toBe(0);
    const d = (await call('GET', `/api/cases/${id}`, tA)).json();
    expect(d.status_history.map((h: any) => h.to_status)).toEqual(['not_relevant', 'with_professional', 'learning', 'new']);
    expect(d.status_history[0]).toMatchObject({ from_status: 'with_professional', reason: 'רחוק מהנכס' });
    expect(d.status_history[3].from_status).toBeNull();
    // reopening a closed case is allowed
    expect((await call('PATCH', `/api/cases/${id}`, tA, { status: 'in_progress' })).json().status).toBe('in_progress');
    // history is append-only for members
    const pg = (await import('pg')).default;
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
    await c.query('begin'); await c.query('set local role authenticated');
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: A })]);
    const upd = await c.query("update case_status_changes set reason = 'x'").catch((e) => e);
    expect(String(upd.message ?? upd.rowCount)).toMatch(/permission denied|^0$/);
    await c.query('rollback');
    await c.end();
  });
  it('impacts endpoint says explicitly when there is no buildings layer', async () => {
    const r = await call('GET', '/api/plans/FIXTURE-001/impacts', tA);
    expect(r.json().coverage).toBe('no_buildings_layer');
    expect(r.json().items).toEqual([]);
  });
  it('impacts measure distance to the boundary in metres', async () => {
    await sql(`insert into sources (id, name, kind, base_url, license, attribution, coverage_note) values ('test_buildings','fixture','file','https://example.test','test','fixture','fixture')`);
    // Building 30 m east of the plan's east edge (x = 180100), inside the 50 m band.
    await sql(`insert into spatial_buildings (source_id, building_ref, geom_itm, geom) select 'test_buildings', 'b1', g, st_transform(g, 4326)
               from (select st_multi(st_setsrid(st_makeenvelope(180130, 650040, 180140, 650050), 2039)) g) x`);
    const r = (await call('GET', '/api/plans/FIXTURE-001/impacts', tA)).json();
    expect(r.coverage).toBe('ok');
    expect(Number(r.items[0].distance_m)).toBeCloseTo(30, 1);
    expect(r.items[0].band_m).toBe(50);
  });
  it('scheduler endpoint refuses user tokens', async () => {
    expect((await call('POST', '/api/internal/scan', tA)).status).toBe(401);
  });
});

describe('plan documents and AI analysis', () => {
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
  it('stores an uploaded PDF and serves it back to members only', async () => {
    const up = await app.inject({ method: 'POST', url: '/api/plans/FIXTURE-001/documents?doc_type=takanon&name=%D7%AA%D7%A7%D7%A0%D7%95%D7%9F.pdf',
      headers: { authorization: `Bearer ${tA}`, 'content-type': 'application/pdf' }, payload: pdf });
    expect(up.statusCode).toBe(201);
    const id = up.json().id;
    const got = await app.inject({ method: 'GET', url: `/api/documents/${id}/file`, headers: { authorization: `Bearer ${tA}` } });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(pdf)).toBe(true);
    expect((await call('GET', `/api/documents/${id}/file`, tOut)).status).toBe(403);
    const plan = (await call('GET', '/api/plans/FIXTURE-001', tA)).json();
    expect(plan.documents.some((d: any) => d.id === id && d.stored)).toBe(true);
  });
  it('stores without starting an analysis when analyze=0 (documents sent from the מבא"ת helper)', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/plans/FIXTURE-001/documents?doc_type=tasrit&analyze=0&name=x.pdf',
      headers: { authorization: `Bearer ${tA}`, 'content-type': 'application/pdf' }, payload: Buffer.concat([pdf, Buffer.from('\n%tasrit')]) });
    expect(r.statusCode).toBe(201);
    expect(r.json().analysis).toBe('skipped');
  });
  it('rejects non-PDF uploads', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/plans/FIXTURE-001/documents', headers: { authorization: `Bearer ${tA}`, 'content-type': 'application/pdf' }, payload: Buffer.from('hello') });
    expect(r.statusCode).toBe(400);
  });
  it('analysis endpoint reports disabled without a key and lists the evidence', async () => {
    const r = (await call('GET', '/api/plans/FIXTURE-001/analysis', tA)).json();
    expect(r.enabled).toBe(false);
    expect(r.evidence.some((e: any) => e.id.startsWith('DOC:'))).toBe(true);
    expect((await call('POST', '/api/plans/FIXTURE-001/analysis', tA)).status).toBe(409);
    // The check against planning law runs without the model, from the plan's own data; each result is also LAW: evidence.
    expect(r.legal.disclaimer).toContain('אינו ייעוץ משפטי');
    expect(r.evidence.some((e: any) => e.id === 'Q:quantity_delta_120')).toBe(true);
    expect(r.evidence.filter((e: any) => e.id.startsWith('LAW:')).map((e: any) => e.id.slice(4)))
      .toEqual(r.legal.results.map((x: any) => x.slug));
  });
  it('builds the handoff document for members only, with the uploaded file listed', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/plans/FIXTURE-001/report', headers: { authorization: `Bearer ${tA}` } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('text/html');
    const html = r.body;
    expect(html).toContain('FIXTURE-001');
    expect(html).toContain('תקנון.pdf');
    expect(html).toContain('בדיקה מול חוק התכנון והבנייה');

    expect((await call('GET', '/api/plans/FIXTURE-001/report', tOut)).status).toBe(403);
  });
});


describe('early warning, timeline, objections, digest, calendar and renewal', () => {
  let caseId = '';
  beforeAll(async () => {
    caseId = (await call('GET', '/api/cases', tA)).json().items[0].id;
    const pid = (await sql<{ id: number }>("select id from plans where plan_number = 'FIXTURE-001'"))[0]!.id;
    await sql("insert into objection_deadlines (plan_id, deadline, source_field, verification_state) values ($1, (now() at time zone 'Asia/Jerusalem')::date + 10, 'objection_deadline', 'needs_verification')", [pid]);
    await sql(`insert into renewal_complexes (complex_no, city, name, status, plan_number, source_url, fetched_at, is_fixture)
               values (999001, 'עיר בדיקה', 'מתחם בדיקה (fixture)', 'תכנון סטטוטורי', 'FIXTURE-001', 'https://data.gov.il/dataset/urban_renewal', now(), true)`);
  });
  it('members record objections without personal details; other workspaces cannot see or add them', async () => {
    expect((await call('POST', `/api/cases/${caseId}/objections`, tB, { filed_by: 'other', filer_label: 'ועד שכונה' })).status).toBe(404);
    expect((await call('POST', `/api/cases/${caseId}/objections`, tA, { filed_by: 'other', source_url: 'http://x' })).status).toBe(400);
    const us = await call('POST', `/api/cases/${caseId}/objections`, tA, { filed_by: 'us', filer_label: 'שם שלא נשמר', filed_on: '2026-12-15' });
    expect(us.status).toBe(200);
    expect(us.json().filer_label).toBeNull();
    const other = await call('POST', `/api/cases/${caseId}/objections`, tA, { filed_by: 'other', filer_label: 'ועד שכונה', note: 'לפי עמוד התוכנית' });
    expect(other.status).toBe(200);
    const o = (await call('GET', `/api/plans/FIXTURE-001/objections`, tA)).json();
    expect(o.recorded).toHaveLength(2);
    expect(o.portal_url).toMatch(/^https:\/\/mavat/);
    expect((await call('GET', `/api/plans/FIXTURE-001/objections`, tB)).json().recorded).toHaveLength(0);
    expect((await call('DELETE', `/api/cases/${caseId}/objections/${other.json().id}`, tB)).status).toBe(404);
    expect((await call('DELETE', `/api/cases/${caseId}/objections/${other.json().id}`, tA)).status).toBe(200);
  });
  it('timeline lists the unverified deadline and the recorded objection', async () => {
    const t = (await call('GET', '/api/plans/FIXTURE-001/timeline', tA)).json();
    expect(t.case_id).toBe(caseId);
    expect(t.steps.some((s: any) => s.kind === 'objection')).toBe(true);
    expect(t.steps.every((s: any) => s.verification !== 'verified')).toBe(true);
  });
  it('objection package is a draft for members only', async () => {
    const r = await call('GET', `/api/cases/${caseId}/objection-package`, tA);
    expect(r.status).toBe(200);
    expect(r.body).toContain('dir="rtl"');
    expect(r.body).toContain('FIXTURE-001');
    expect((await call('GET', `/api/cases/${caseId}/objection-package`, tB)).status).toBe(404);
  });
  it('calendar file holds the open case deadline marked as needing verification', async () => {
    const r = await call('GET', '/api/calendar.ics', tA);
    expect(r.status).toBe(200);
    expect(r.body).toContain('BEGIN:VCALENDAR');
    expect(r.body).toContain('(דרוש אימות)');
    expect((await call('GET', '/api/calendar.ics', tB)).body).not.toContain('BEGIN:VEVENT');
  });
  it('digest answers even when nothing is new, and lists deadlines of open cases', async () => {
    const d = (await call('GET', '/api/digest', tA)).json();
    expect(typeof d.total).toBe('number');
    expect(Array.isArray(d.sources)).toBe(true);
    expect(d.deadlines_soon.length).toBeGreaterThanOrEqual(1);
    expect((await call('GET', '/api/digest', tB)).json().deadlines_soon).toHaveLength(0);
  });
  it('renewal complexes are listed with their linked plan and are read-only for members', async () => {
    const r = (await call('GET', '/api/renewal?upcoming=1', tA)).json();
    const x = r.items.find((i: any) => i.complex_no === 999001);
    expect(x.upcoming).toBe(true);
    expect(x.is_fixture).toBe(true);
    expect(x.linked_plan).toBeTruthy();
    expect(r.cities.some((c: any) => c.v === 'עיר בדיקה')).toBe(true);
  });
});

describe('relay in Israel for local committees', () => {
  const relay = { authorization: `Bearer ${'r'.repeat(40)}` };
  const page = `<h2>פרסומי בקשה</h2><table><tbody><tr><td>20231354</td><td>08/12/2026</td><td>פרסומי הקלה ושימוש חורג</td><td>פרסומים</td>
<td><a href="https://archive.gis-net.co.il/Aloneem/Pirsumim/779/527e73f5.pdf">x</a></td></tr></tbody></table>`;
  it('refuses without the relay token', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/internal/relay/local-jobs' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/internal/relay/local-jobs', headers: { authorization: `Bearer ${'x'.repeat(40)}` } })).statusCode).toBe(401);
  });
  it('lists committee pages only on the committees service, and stores a relayed page', async () => {
    expect((await call('POST', '/api/local-notices/refresh', tOut)).status).toBe(403);
    expect((await call('POST', '/api/local-notices/refresh', tA)).json()).toMatchObject({ queued: true });
    const j = (await app.inject({ method: 'GET', url: '/api/internal/relay/local-jobs', headers: relay })).json();
    expect(j.jobs.length).toBeGreaterThan(0);
    expect(j.jobs.every((x: any) => x.url.startsWith('https://handasi.complot.co.il/'))).toBe(true);
    const site = j.jobs.find((x: any) => x.committee_id).site_id;
    const r = (await app.inject({ method: 'POST', url: '/api/internal/relay/local-result', headers: relay, payload: { site_id: site, status: 200, html: page } })).json();
    expect(r).toMatchObject({ stored: 1, stop: false });
    const again = (await app.inject({ method: 'POST', url: '/api/internal/relay/local-result', headers: relay, payload: { site_id: site, status: 200, html: page } })).json();
    expect(again.stored).toBe(0);
    // read today and no new request: nothing more to hand out
    const later = (await app.inject({ method: 'GET', url: '/api/internal/relay/local-jobs', headers: relay })).json();
    expect(later.jobs).toEqual([]);
  });
  it('tells the relay to stop on a block', async () => {
    const r = (await app.inject({ method: 'POST', url: '/api/internal/relay/local-result', headers: relay, payload: { site_id: 3, status: 429, html: null } })).json();
    expect(r.stop).toBe(true);
    const c = (await app.inject({ method: 'POST', url: '/api/internal/relay/local-result', headers: relay, payload: { site_id: 3, status: 200, html: '<html>Just a moment...</html>' } })).json();
    expect(c.stop).toBe(true);
  });
  it('serves the install files publicly', async () => {
    const r = await app.inject({ method: 'GET', url: '/relay/setup.sh' });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain('planguard-relay.timer');
  });
});

describe('committee coverage', () => {
  it('lists every committee with its system, links found Complot sites by folder, and lists unlinked ones', async () => {
    const { syncPlanningCommittees } = await import('../src/worker/committees.ts');
    const areas = { features: [
      { attributes: { plan_area_name: 'רמת גן', district_name: 'תל-אביב', n: 292 } },
      { attributes: { plan_area_name: 'רמת גן', district_name: 'מטה', n: 2 } },
      { attributes: { plan_area_name: 'חוף אשקלון', district_name: 'דרום', n: 252 } },
      { attributes: { plan_area_name: 'עפולה', district_name: 'צפון', n: 264 } },
    ] };
    const out = await syncPlanningCommittees({ force: true, fetchImpl: async () => new Response(JSON.stringify(areas)) });
    expect(out.stored).toBe(3);
    await sql(`insert into local_committees (platform, site_id, folder, active, last_checked_at, last_status) values
               ('complot', 301, 'RamatGan', true, now(), 'ok'), ('complot', 302, 'Somewhere', true, now(), 'ok')
               on conflict do nothing`);
    const res = await call('GET', '/api/coverage/committees', tA);
    const r = res.json();
    const rg = r.items.find((x: any) => x.name === 'רמת גן');
    expect(rg).toMatchObject({ platform: 'complot', xplan_plans: 294, last_status: 'ok' });
    expect(rg.sites).toBeGreaterThan(0);
    expect(r.items.find((x: any) => x.name === 'חוף אשקלון')).toMatchObject({ platform: 'bartech' });
    expect(r.items.find((x: any) => x.name === 'עפולה')).toMatchObject({ platform: 'unknown', sites: 0 });
    expect(r.unlinked.some((x: any) => x.folder === 'Somewhere')).toBe(true);
    expect(r.unlinked.some((x: any) => x.folder === 'RamatGan')).toBe(false);
    expect((await call('GET', '/api/coverage/committees', tOut)).status).toBe(403);
  });
});
