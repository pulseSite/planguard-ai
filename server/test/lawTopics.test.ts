import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { resetTestDb, sql, fixtureFeature, fakeFetch } from './helpers.ts';
import { approvalGazette, claimWindowStart, lawTags, matchSection122, matchSection149, matchSection188 } from '../src/ai/lawTopics.ts';
import { checkPlanAgainstLaw } from '../src/ai/legal.ts';
import { israelDate } from '../src/lib/time.ts';

const day = (n: number) => { const d = new Date(`${israelDate()}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Wording taken from real plans in the national plan database.
describe('recognising sections from the plan text', () => {
  it('section 122: division without consent, not with consent or a single owner', () => {
    const l = (objectives: string) => matchSection122({ objectives })?.level ?? null;
    expect(l('1. איחוד וחלוקה ללא הסכמת הבעלים')).toBe('no_consent');
    expect(l('הסדרת החזקה על הקרקע, חלוקה חדשה ללא הסכמה')).toBe('no_consent');
    expect(l('1. איחוד וחלוקה עפ"י סעיף 62א (א) 1.')).toBe('unstated');
    expect(l('איחוד וחלוקה בהסכמת כל הבעלים בכל תחום התכנית')).toBeNull();
    expect(l('חלוקה מחדש של זכויות הבנייה')).toBeNull();
    expect(l('תוספת קומה')).toBeNull();
  });
  it('sections 188 and 195-196: public needs, and public land given another use', () => {
    const l = (objectives: string, land_uses?: string[]) => matchSection188({ objectives, land_uses })?.level ?? null;
    expect(l('הפקעת קרקע לטובת דרך לפי סעיף 62 א (א) (19)')).toBe('explicit');
    expect(l('שינוי יעוד מדרך מאושרת למגורים')).toBe('rezoned');
    expect(l('שינוי ייעוד משצ"פ למגורים א\'')).toBe('rezoned');
    expect(l('כצנלסון 31 בית דגן - ביטול הפקעה')).toBe('rezoned');
    expect(l('1. הרחבת דרך קיימת. 2. קו בניין')).toBe('public');
    expect(l('שינוי ייעוד ממגורים ב\' לשטח ציבורי פתוח')).toBe('public');
    expect(l('שינוי יעוד משצ"פ לדרך')).toBeNull(); // one public use to another
    expect(l('הצרחת שטחים בין דרך מאושרת למגורים ללא הפקעה')).toBeNull();
    expect(l('תוספת קומה', ['מגורים א', 'דרך מוצעת'])).toBe('road');
    expect(l('תוספת קומה', ['דרך מאושרת'])).toBeNull();
  });
  it('sections 149 and 151: a relief, not the light rail and not a ban on reliefs', () => {
    const m = (objectives: string) => !!matchSection149({ objectives });
    expect(m('1. שינוי קו בניין. 2. הקלה בקו הבניין הדרומי')).toBe(true);
    expect(m('הסדרת שימוש חורג במגרש')).toBe(true);
    expect(m('בסמיכות לתחנת הרכבת הקלה')).toBe(false);
    expect(m('לא יותרו הקלות או שימושים חורגים בתחום התכנית')).toBe(false);
  });
  it('section 197: approved plans, counted from the gazette publication of the approval', () => {
    const p = { status: 'אישור', stage: 'פרסום אישור', gazette: '2024-02-29' };
    expect(lawTags(p).s197).toEqual({ level: 'approved', gazette: '2024-02-29', until: '2027-02-28' });
    expect(approvalGazette({ ...p, approval_discussion: '2024-05-01' })).toBeNull(); // still the deposit's date
    expect(approvalGazette({ ...p, status: 'הפקדה להתנגדויות/השגות' })).toBeNull();
  });
});

describe('the check against the law', () => {
  const run = (f: Record<string, string>) => {
    const r = checkPlanAgainstLaw(Object.entries(f).map(([id, value]) => ({ id, label: id, value, source: 'x' })), '2026-12-22');
    return (slug: string) => r.find((x) => x.slug === slug);
  };
  it('states the end of the claim window, always to be verified', () => {
    const open = run({ 'F:status': 'אישור', 'F:stage': 'פרסום אישור', 'D:gazette_publication': '2025-03-10' })('compensation-197')!;
    expect(open.status).toBe('verify');
    expect(open.finding_he).toContain('10.3.2028');
    expect(open.finding_he).toContain('דרוש אימות');
    expect(run({ 'F:status': 'אישור', 'F:stage': 'פרסום אישור', 'D:gazette_publication': '2020-03-10' })('compensation-197')!.finding_he).toContain('עבר');
  });
  it('mentions an appeal only around the decision', () => {
    expect(run({ 'F:status': 'הכרעה בהתנגדויות / אישור' })('appeal-110-112')).toBeDefined();
    expect(run({ 'F:status': 'אישור', 'F:stage': 'פרסום אישור', 'D:gazette_publication': '2026-12-01' })('appeal-110-112')).toBeDefined();
    expect(run({ 'F:status': 'אישור', 'F:stage': 'פרסום אישור', 'D:gazette_publication': '2026-01-01' })('appeal-110-112')).toBeUndefined();
    expect(run({ 'F:status': 'הפקדה להתנגדויות/השגות' })('appeal-110-112')).toBeUndefined();
  });
  it('quotes the plan for 195-196 and 122, and ignores the light rail for 149', () => {
    const r = run({ 'F:status': 'אישור', 'F:objectives': 'שינוי יעוד מדרך למגורים. איחוד וחלוקה ללא הסכמה. ליד הרכבת הקלה' });
    expect(r('rezoned-public-land-195-196')).toMatchObject({ status: 'verify', evidence_refs: ['F:objectives'] });
    expect(r('reparcelling')!.finding_he).toContain('ללא הסכמת כל הבעלים');
    expect(r('relief-limits')).toBeUndefined();
  });
});

describe('scan, filter and count', () => {
  let app: any, closePool: () => Promise<void>, token = '', scan: typeof import('../src/worker/scan.ts');
  const ms = (iso: string) => Date.parse(`${iso}T10:00:00Z`);
  const plan = (n: number, pl_objectives: string, over = {}) => fixtureFeature({ objectid: n, pl_number: `FIXTURE-${n}`, pl_objectives, ...over });
  const approved = (n: number, gazette: string) => plan(n, 'תוספת קומה', { station_desc: 'אישור', internet_short_status: 'פרסום אישור', pl_date_8: ms(gazette) });
  beforeAll(async () => {
    resetTestDb('planguard_test_law');
    process.env.SUPABASE_JWT_SECRET = 'test-secret-test-secret-test-secret-123';
    process.env.LOG_LEVEL = 'silent';
    const { buildApp } = await import('../src/api/app.ts');
    scan = await import('../src/worker/scan.ts');
    ({ closePool } = await import('../src/lib/db.ts'));
    app = await buildApp();
    const [u] = await sql<{ id: string }>("insert into auth.users (email) values ('a@x.test') returning id");
    const [w] = await sql<{ id: string }>("insert into workspaces (name) values ('A') returning id");
    await sql("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'owner')", [u!.id, w!.id]);
    token = await new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setSubject(u!.id)
      .setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
    await scan.runScan({ trigger: 'test', where: '1=1', isFixture: true, fetchImpl: fakeFetch([
      plan(1, 'שינוי יעוד מדרך למגורים'), plan(2, 'הפקעת קרקע לטובת דרך'), plan(3, 'איחוד וחלוקה'),
      approved(4, day(-30)), approved(5, day(-1000)), approved(6, day(-1200)),
    ]) });
    const [k] = await sql<{ id: number }>("select id from local_committees where active limit 1");
    await sql(`insert into local_notices (committee_id, kind, entity_number, publication_date, doc_type, description, source_url) values
      ($1, 'request', '1', $2, 'פרסומי הקלה ושימוש חורג', 'הקלה בקו בניין', 'https://x.test'),
      ($1, 'request', '2', $2, 'פרסום', 'ליד הרכבת הקלה', 'https://x.test'),
      ($1, 'request', '3', $3, 'פרסומי הקלה ושימוש חורג', 'ישן', 'https://x.test')`, [k!.id, day(-3), day(-60)]);
  });
  afterAll(async () => { await app?.close(); await closePool?.(); });
  const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).json();
  const numbers = (r: any) => r.items.map((i: any) => i.plan_number);

  it('the scan marks plans, and each filter lists them strongest first', async () => {
    expect(numbers(await get('/api/plans?law=s188'))).toEqual(['FIXTURE-2', 'FIXTURE-1']);
    expect(numbers(await get('/api/plans?law=s188&law_level=rezoned'))).toEqual(['FIXTURE-1']);
    expect(numbers(await get('/api/plans?law=s122'))).toEqual(['FIXTURE-3']);
  });
  it('compensation: the window that closes first comes first, and closed ones are left out', async () => {
    expect(numbers(await get('/api/plans?law=s197&scope=all'))).toEqual(['FIXTURE-5', 'FIXTURE-4']);
    expect((await get('/api/stats')).law).toEqual({ s127: 0, s122: 1, s188: 2, s197: 2, s149: 0, notices_s149: 1 });
  });
  it('committee notices are marked and filtered by section', async () => {
    const r = await get('/api/local-notices?law=s149');
    expect(r.items.map((i: any) => i.entity_number)).toEqual(['1']);
    expect(r.items[0].law).toEqual(['s149']);
  });
  it('a plan whose text changes is marked again by the next scan', async () => {
    await scan.runScan({ trigger: 'test', where: '1=1', isFixture: true, fetchImpl: fakeFetch([plan(3, 'תוספת קומה')]) });
    expect(numbers(await get('/api/plans?law=s122'))).toEqual([]);
  });
  it('loads older approved plans once, only when the coverage window is shorter than the claim window', async () => {
    let asked = '';
    const f = async (url: string) => { asked = new URL(url).searchParams.get('where')!; return fakeFetch([approved(7, day(-500))])(url); };
    const r = await scan.loadApprovedPlans(day(-60), () => {}, f);
    expect(r?.status).toBe('succeeded');
    expect(asked).toContain(claimWindowStart(israelDate()));
    expect((await scan.loadApprovedPlans(day(-60), () => {}, f))?.status).toBe('skipped');
    expect(await scan.loadApprovedPlans('2000-01-01', () => {}, f)).toBeNull();
    expect((await get('/api/stats')).law.s197).toBe(3);
  });
});
