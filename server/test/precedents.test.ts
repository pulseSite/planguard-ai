import { afterAll, describe, expect, it } from 'vitest';
import { resetTestDb, sql } from './helpers.ts';

resetTestDb('planguard_test_precedents');
const { withService, withUser, closePool } = await import('../src/lib/db.ts');
const P = await import('../src/ai/precedents.ts');

afterAll(async () => { await closePool(); });

describe('precedent library', () => {
  it('the seed migration loads every precedent in the data file, each with a source and a category', async () => {
    const file = P.readPrecedentFile();
    const rows = await sql<{ n: number; no_src: number; no_q: number }>(
      "select count(*)::int n, count(*) filter (where source_url !~ '^https://')::int no_src, count(*) filter (where cardinality(questions_he) = 0)::int no_q from precedents");
    expect(rows[0]!.n).toBe(file.precedents.length);
    expect(rows[0]!.no_src).toBe(0);
    expect(rows[0]!.no_q).toBe(0);
  });

  it('loading again is an upsert, not a duplicate', async () => {
    const n = await withService((c) => P.loadPrecedents(c));
    const rows = await sql<{ n: number }>('select count(*)::int n from precedents');
    expect(rows[0]!.n).toBe(n);
  });

  it('members can read, non-members and anonymous cannot', async () => {
    const [m, out] = (await sql<{ id: string }>("insert into auth.users (email) values ('m@x.test'), ('o@x.test') returning id")).map((r) => r.id);
    const [w] = await sql<{ id: string }>("insert into workspaces (name) values ('W') returning id");
    await sql("insert into memberships (user_id, workspace_id, role) values ($1, $2, 'member')", [m, w!.id]);
    const seen = (u: string) => withUser(u, async (c) => (await c.query('select count(*)::int n from precedents')).rows[0].n);
    expect(await seen(m!)).toBeGreaterThan(0);
    expect(await seen(out!)).toBe(0);
    const anon = await sql<{ ok: boolean }>("select has_table_privilege('anon', 'public.precedents', 'select') ok");
    expect(anon[0]!.ok).toBe(false);
    await expect(withUser(m!, (c) => c.query("update precedents set title = 'x'"))).rejects.toThrow();
  });

  it('finds the publication-defect precedent for a publication point', async () => {
    const r = await withService((c) => P.findPrecedents(c, { category: 'הליך ופרסום', text: 'לא נמסרה הודעה לבעלים ולא הוצב שלט, פגם בפרסום ההפקדה' }));
    expect(r.length).toBeGreaterThan(0);
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r[0]!.title).toContain('תנאי הפרסום');
    expect(r[0]!.matched_terms.length).toBeGreaterThan(0);
    for (const k of ['id', 'title', 'court', 'decision_date', 'case_number', 'official_url', 'holding_he', 'outcome']) expect(r[0]).toHaveProperty(k);
  });

  it('keyword overlap alone can match across categories, but noise returns nothing', async () => {
    const trees = await withService((c) => P.findPrecedents(c, { category: 'אחר', text: 'כריתת עצים בוגרים וסקר עצים' }));
    expect(trees[0]?.categories).toContain('סביבה ועצים');
    const none = await withService((c) => P.findPrecedents(c, { category: 'אחר', text: 'קקקק זזזז' }));
    expect(none.length).toBe(0);
  });

  it('fixtures stay out of results unless asked for', async () => {
    const file = P.readPrecedentFile();
    const fx = { ...file.precedents[0]!, slug: 'fixture-only', title: 'נתון בדיקה: תקדים פרסום', categories: ['הליך ופרסום' as const] };
    await withService((c) => P.loadPrecedents(c, { captured_at: file.captured_at, precedents: [fx] }, { isFixture: true }));
    const real = await withService((c) => P.findPrecedents(c, { category: 'הליך ופרסום', text: 'פרסום' }, 50));
    expect(real.some((r) => r.title.startsWith('נתון בדיקה'))).toBe(false);
    const all = await withService((c) => P.findPrecedents(c, { category: 'הליך ופרסום', text: 'פרסום' }, 50, { includeFixtures: true }));
    expect(all.some((r) => r.title.startsWith('נתון בדיקה'))).toBe(true);
    await sql("delete from precedents where slug = 'fixture-only'");
  });

  it('for a plan: guesses categories from its text and returns sourced questions', async () => {
    const [plan] = await sql<{ id: number }>(
      `insert into plans (source_id, plan_number, current_hash, name, objectives, is_fixture)
       values ('xplan', 'FIXTURE-PREC-1', 'fixture', 'תוכנית בדיקה (fixture)', 'הפקעה של מגרשים פרטיים לשטח ציבורי פתוח ולמבני ציבור, איחוד וחלוקה', true) returning id`);
    const r = await withService((c) => P.findPrecedentsForPlan(c, Number(plan!.id)));
    expect(r!.categories).toEqual(expect.arrayContaining(['שטחים ציבוריים', 'זכויות ושווי']));
    expect(r!.precedents.length).toBeGreaterThan(0);
    expect(r!.questions.length).toBeGreaterThan(0);
    const ids = new Set(r!.precedents.map((p) => p.id));
    for (const q of r!.questions) expect(q.precedent_ids.every((id) => ids.has(id))).toBe(true);
    expect(await withService((c) => P.findPrecedentsForPlan(c, -1))).toBeNull();
  });

  it('evidence items use PREC:<id> and carry the source link and verification state', async () => {
    const r = await withService((c) => P.findPrecedents(c, { category: 'סביבה ועצים', text: 'זיהום קרקע סקר סיכונים' }));
    const ev = P.precedentEvidence(r);
    expect(ev[0]!.id).toBe(`PREC:${r[0]!.id}`);
    expect(ev[0]!.source).toMatch(/^https:\/\//);
    expect(JSON.stringify(ev[0]!.value)).toMatch(/אימות|נוסח רשמי/);
  });
});

describe('tokenize and data checks', () => {
  it('strips one-letter prefixes and stop words', () => {
    const t = P.tokenize('והפקעה של השטחים הציבוריים בתוכנית');
    expect(t).toContain('והפקעה');
    expect(t).toContain('הפקעה');
    expect(t).not.toContain('של');
    expect(t).not.toContain('בתוכנית'.slice(1));
  });

  it('the data file never states harm as established and uses only known categories', () => {
    const file = P.readPrecedentFile();
    for (const p of file.precedents) {
      expect(JSON.stringify(p)).not.toContain('נזק');
      expect(p.categories.every((c) => (P.CATEGORIES as readonly string[]).includes(c))).toBe(true);
    }
  });

  it('the checked-in seed migration matches the data file', async () => {
    const { readFileSync } = await import('node:fs');
    const seed = readFileSync(new URL('../../db/migrations/20261220000008_precedents_seed.sql', import.meta.url), 'utf8');
    expect(seed).toBe(P.seedSql());
  });
});
