import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { resetTestDb, sql, fixtureFeature, fakeFetch } from './helpers.ts';
import { matchSection127 } from '../src/ai/section127.ts';
import { checkPlanAgainstLaw } from '../src/ai/legal.ts';

// Wording taken from real plans in the national plan database.
const level = (objectives: string, name = '') => matchSection127({ name, objectives })?.level ?? null;

describe('recognising section 127 from the plan text', () => {
  it('a merger without consent and without a new division is the strongest match', () => {
    expect(level("א. איחוד חלקות ללא הסכמת הבעלים בכל תחום התכנית. 2. קביעת חזית מסחרית")).toBe('merge');
    expect(level('1. איחוד חלקות 434 ו-435 בגוש 6158,שלא בהסכמת הבעלים ,לפי סעיף 62א(א)(1)')).toBe('merge');
    expect(level('הוספת שטחי בניה', 'איחוד למגרשים ללא הסכמה ושינוי הוראות בניה')).toBe('merge');
  });
  it('a merger with a new division without consent only needs checking for jointly held plots', () => {
    expect(level('איחוד וחלוקה ללא הסכמת בעלים')).toBe('joint');
    expect(level('איחוד וחלוקת ללא הסכמת בעלים')).toBe('joint');
    expect(level('אחוד וחלוקה ללא הסכמת בעלים')).toBe('joint');
    expect(level('חלוקה ואיחוד ללא הסכמה')).toBe('joint');
  });
  it('a merger that does not state consent is marked as such', () => {
    expect(level('1. איחוד 4 מגרשים למגרש אחד. 2. הגדלת מספר יחידות דיור')).toBe('unstated');
    expect(level('איחוד מגרשים וחלוקת שטחי בנייה בין המבנים')).toBe('unstated');
  });
  it('consent, a single owner and unrelated uses of the word do not match', () => {
    expect(level('איחוד חלקות בהסכמת כל הבעלים')).toBeNull();
    expect(level('1) איחוד המגרשים (בבעלות יחיד). 2) שינוי ייעוד')).toBeNull();
    expect(level('איחוד וחלוקה בהסכמת הבעלים')).toBeNull();
    expect(level('איחוד וחלוקה')).toBeNull();
    expect(level('1. קביעת הוראות לאיחוד וח')).toBeNull(); // cut by the source
    expect(level('ביטול איחוד מגרשים שנקבע בתוכנית הקודמת')).toBeNull();
    expect(level('תכנון שתי שכונות מגורים בעין חרוד איחוד')).toBeNull();
    expect(level('איחוד ייעודים מאזור מגורים ושצ"פ')).toBeNull();
    expect(level('בניין בחלקה 127 לפי תוכנית 127/6/1')).toBeNull();
    expect(matchSection127({ name: null, objectives: null })).toBeNull();
  });
});

describe('the check against the law', () => {
  const ev = (objectives: string, status = 'הפקדה להתנגדויות/השגות') => [
    { id: 'F:status', label: 'סטטוס', value: status, source: 'x' }, { id: 'F:objectives', label: 'מטרות', value: objectives, source: 'x' }];
  const get = (...a: Parameters<typeof ev>) => checkPlanAgainstLaw(ev(...a)).find((r) => r.slug === 'merge-without-consent-127');
  it('is always something to verify, quotes the plan and cites its evidence', () => {
    const r = get('איחוד חלקות ללא הסכמת הבעלים')!;
    expect(r.status).toBe('verify');
    expect(r.evidence_refs).toEqual(['F:objectives']);
    expect(r.finding_he).toContain('"איחוד חלקות ללא הסכמת הבעלים"');
    expect(r.recommendation_he).toContain('עוד לא אושרה');
    expect(get('איחוד חלקות ללא הסכמת הבעלים', 'אישור')).toBeDefined();
    expect(get('תוספת קומה')).toBeUndefined();
  });
});

describe('list, filter and count', () => {
  let app: any, closePool: () => Promise<void>, token = '';
  beforeAll(async () => {
    resetTestDb('planguard_test_s127');
    process.env.SUPABASE_JWT_SECRET = 'test-secret-test-secret-test-secret-123';
    process.env.LOG_LEVEL = 'silent';
    const { buildApp } = await import('../src/api/app.ts');
    const { runScan } = await import('../src/worker/scan.ts');
    ({ closePool } = await import('../src/lib/db.ts'));
    app = await buildApp();
    const [u] = await sql<{ id: string }>("insert into auth.users (email) values ('a@x.test') returning id");
    const [w] = await sql<{ id: string }>("insert into workspaces (name) values ('A') returning id");
    await sql("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'owner')", [u!.id, w!.id]);
    token = await new SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'HS256' }).setSubject(u!.id)
      .setAudience('authenticated').setExpirationTime('1h').sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
    const plan = (n: number, pl_objectives: string, over = {}) => fixtureFeature({ objectid: n, pl_number: `FIXTURE-${n}`, pl_objectives, ...over });
    await runScan({ trigger: 'test', where: '1=1', isFixture: true, fetchImpl: fakeFetch([
      plan(1, 'תוספת קומה'), plan(2, 'איחוד שני מגרשים'), plan(3, 'איחוד וחלוקה ללא הסכמה'),
      plan(4, 'איחוד חלקות ללא הסכמת הבעלים'), plan(5, 'איחוד חלקות ללא הסכמה', { station_desc: 'אישור' }),
    ]) });
  });
  afterAll(async () => { await app?.close(); await closePool?.(); });
  const get = async (url: string) => (await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).json();
  const numbers = (r: any) => r.items.map((i: any) => i.plan_number);

  it('filters, strongest match first, and pages in that order', async () => {
    const all = numbers(await get('/api/plans?law=s127'));
    expect(all.slice(0, 2).sort()).toEqual(['FIXTURE-4', 'FIXTURE-5']);
    expect(all.slice(2)).toEqual(['FIXTURE-3', 'FIXTURE-2']);
    const p1 = await get('/api/plans?law=s127&limit=3');
    const p2 = await get(`/api/plans?law=s127&limit=3&cursor=${p1.next_cursor}`);
    expect([...numbers(p1), ...numbers(p2)]).toEqual(all);
    expect(numbers(await get('/api/plans?law=s127&law_level=joint'))).toEqual(['FIXTURE-3']);
    expect(numbers(await get(`/api/plans?law=s127&law_level=merge&scope=all&status=${encodeURIComponent('אישור')}`))).toEqual(['FIXTURE-5']);
  });
  it('labels plans in the ordinary list and counts them', async () => {
    const r = await get('/api/plans');
    const by = new Map<string, any>(r.items.map((i: any) => [i.plan_number, i]));
    expect(by.size).toBe(5);
    expect(by.get('FIXTURE-1').law).toEqual([]);
    expect(by.get('FIXTURE-4').law).toContainEqual(expect.objectContaining({ topic: 's127', level: 'merge' }));
    expect(by.get('FIXTURE-4')).not.toHaveProperty('law_tags');
    expect((await get('/api/stats')).law.s127).toBe(4);
  });
});
