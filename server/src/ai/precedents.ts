import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';

/**
 * Precedent library: published planning decisions in which objections or appeals succeeded (or, as counter-examples,
 * failed). Retrieval only: we do not fine-tune a model. For a plan we pick similar precedents by category and
 * keyword overlap, hand them to the analysis as evidence ids PREC:<id>, and surface the questions they suggest.
 * Legal research support for professional review, never legal advice. Public sources only, no personal data.
 */

export const CATEGORIES = ['צפיפות ובינוי', 'שטחים ציבוריים', 'תנועה וחניה', 'הריסה ופינוי', 'סביבה ועצים', 'שימור ומורשת',
  'תשתיות ומפגעים', 'זכויות ושווי', 'הליך ופרסום', 'אחר'] as const;
export type Category = typeof CATEGORIES[number];

export const OUTCOME_HE = { accepted: 'ההתנגדות או הערר התקבלו', partially: 'התקבלו בחלקם', rejected: 'נדחו (דוגמה נגדית)' } as const;
export const VERIFICATION_HE = {
  official_text: 'נקרא נוסח רשמי',
  secondary_report: 'לפי דיווח, דרוש אימות מול נוסח ההחלטה',
} as const;
export const DISCLAIMER_HE = 'חומר עזר למחקר משפטי ותכנוני לבדיקה מקצועית. אינו ייעוץ משפטי.';

export interface PrecedentInput {
  slug: string; title: string; court: string;
  forum_level: 'supreme' | 'district_court' | 'appeals_committee' | 'district_committee' | 'national_council' | 'local_committee';
  decision_type: 'plan' | 'permit';
  decision_date: string | null; date_note: string | null; case_number: string | null;
  official_url: string | null; source_url: string; extra_sources: string[];
  source_kind: 'official' | 'municipal' | 'press' | 'ngo';
  verification: keyof typeof VERIFICATION_HE; verification_note: string | null;
  plan_ref: string | null; place: string | null; plan_type: string | null; objector_type: string | null;
  outcome: keyof typeof OUTCOME_HE; categories: Category[]; tags: string[];
  summary_he: string; holding_he: string; questions_he: string[];
}

export interface PrecedentMatch {
  id: number; title: string; court: string; decision_date: string | null; date_note: string | null; case_number: string | null;
  official_url: string | null; source_url: string; holding_he: string; summary_he: string; outcome: PrecedentInput['outcome'];
  verification: PrecedentInput['verification']; categories: Category[]; questions_he: string[];
  score: number; matched_terms: string[];
}

// ---------------------------------------------------------------- text matching

const STOP = new Set(['של', 'את', 'על', 'עם', 'או', 'גם', 'כי', 'לא', 'אם', 'זה', 'זו', 'הוא', 'היא', 'הם', 'אשר', 'כל', 'בין', 'לפי',
  'תוכנית', 'התוכנית', 'תכנית', 'התכנית', 'קביעת', 'שינוי', 'הוראות', 'מטרת', 'עיקרי', 'יעוד', 'ייעוד', 'מגרש', 'מגרשים', 'שטח',
  'בנייה', 'בניה', 'והוראות', 'לרבות', 'ועוד', 'בהתאם', 'מתוך', 'אחר', 'כולל', 'שטחי',
  // forum words: they name the decision maker, not the subject of the plan
  'עליון', 'העליון', 'משפט', 'המשפט', 'ועדת', 'הוועדה', 'ועדה', 'ערר', 'הערר', 'עררים', 'העררים', 'מחוזית', 'המחוזית', 'מקומית', 'המקומית']);
const PREFIX = /^[והבלמשכ]/;

/**
 * Hebrew-aware terms: lower-case, no punctuation (quotes inside abbreviations kept). A word with a one-letter prefix
 * (ו, ה, ב, ל, מ, ש, כ) also yields its stripped form, in the same group, so the two count once.
 */
export function termGroups(text: string, max = 40): string[][] {
  const groups: string[][] = [];
  const seen = new Set<string>();
  const words = text.toLowerCase().replace(/[׳']/g, '').replace(/[״]/g, '"').split(/[^\p{L}\p{N}"]+/u);
  for (let w of words) {
    w = w.replace(/^"+|"+$/g, '');
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w) || seen.has(w)) continue;
    const g = [w];
    if (w.length >= 5 && PREFIX.test(w)) { const s = w.slice(1); if (!STOP.has(s) && !seen.has(s)) g.push(s); }
    g.forEach((t) => seen.add(t));
    groups.push(g);
    if (groups.length >= max) break;
  }
  return groups;
}
export const tokenize = (text: string, max = 40): string[] => termGroups(text, max).flat();

export function searchText(p: Pick<PrecedentInput, 'title' | 'summary_he' | 'holding_he' | 'tags' | 'plan_type' | 'categories' | 'questions_he'>): string {
  return [p.title, p.summary_he, p.holding_he, p.plan_type ?? '', ...p.tags, ...p.categories, ...p.questions_he].join(' ').toLowerCase().replace(/[׳']/g, '').replace(/[״]/g, '"');
}

/** Words in plan text that point at an objection category. Used when the caller has no category yet (a whole plan). */
const CATEGORY_HINTS: [Category, RegExp][] = [
  ['שטחים ציבוריים', /שצ"?פ|שטח ציבורי|שטחים ציבוריים|מבני ציבור|מבנים ומוסדות ציבור|גן ציבורי|פארק/],
  ['הריסה ופינוי', /להריסה|הריסה|פינוי|הריסת/],
  ['סביבה ועצים', /עצים|עץ |כריתה|זיהום|חוף|נחל|שמורה|יער|סביבה|רעש/],
  ['שימור ומורשת', /שימור|מורשת|עתיקות|היסטורי/],
  ['תנועה וחניה', /דרך|דרכים|חני|תחבורה|רכבת|כביש|צומת|מחלף|גשר|מסילה|אופניים/],
  ['צפיפות ובינוי', /קומות|קומה|צפיפות|יח"?ד|יחידות דיור|תוספת זכויות|גובה|מגדל|עיבוי|התחדשות|פינוי-בינוי|תמ"?א 38/],
  ['תשתיות ומפגעים', /חשמל|גז|דלק|ביוב|הצפה|קו מתח|תשתית|מתקן|קרינה/],
  ['זכויות ושווי', /איחוד וחלוקה|הפקעה|זכויות בנייה|טבלת הקצאה|איזון|תמריץ/],
  ['הליך ופרסום', /הקלה|סמכות|פרסום|הפקדה/],
];
export function guessCategories(text: string): Category[] {
  return CATEGORY_HINTS.filter(([, re]) => re.test(text)).map(([c]) => c);
}

// ---------------------------------------------------------------- retrieval

/**
 * Precedents most similar to one objection point (or any Hebrew text): category match first, then keyword overlap,
 * then forum weight. Needs a category match or at least two shared terms; otherwise returns nothing rather than noise.
 */
export async function findPrecedents(c: pg.PoolClient, q: { category: string; text: string }, limit = 3,
  opts: { includeFixtures?: boolean } = {}): Promise<PrecedentMatch[]> {
  const groups = termGroups(q.text);
  const r = await c.query<PrecedentMatch & { cat: boolean; hits: number }>(
    `with q as (select * from unnest($2::text[], $5::int[]) as q(tok, g)),
          s as (
            select p.*, ($1 <> 'אחר' and $1 = any(p.categories)) cat,
                   array(select tok from q where position(' ' || tok in ' ' || p.search_text) > 0) matched_terms,
                   (select count(distinct g) from q where position(' ' || tok in ' ' || p.search_text) > 0)::int hits
              from precedents p where ($4 or not p.is_fixture))
     select id::int, title, court, decision_date, date_note, case_number, official_url, source_url, holding_he, summary_he,
            outcome, verification, categories, questions_he, matched_terms, cat, hits,
            round(((case when cat then 5 else 0 end) + hits
              + case forum_level when 'supreme' then 1.5 when 'district_court' then 1 when 'national_council' then 1 else 0.5 end
              + case decision_type when 'plan' then 0.5 else 0 end
              + case outcome when 'accepted' then 1 when 'partially' then 0.5 else 0 end
              + case verification when 'official_text' then 0.5 else 0 end)::numeric, 2)::float8 score
       from s
      where cat or hits >= 2
      order by score desc, decision_date desc nulls last, id
      limit $3`, [q.category, groups.flat(), limit, !!opts.includeFixtures, groups.flatMap((g, i) => g.map(() => i))]);
  return r.rows.map(({ cat: _cat, hits: _hits, ...row }) => row);
}

/**
 * For a whole plan: similar precedents and the questions worth asking, built from the plan's own fields and layer names.
 * Each question carries the precedent ids it comes from, so it can be shown with its source.
 */
export async function findPrecedentsForPlan(c: pg.PoolClient, planId: number, limit = 5): Promise<{
  categories: Category[]; precedents: PrecedentMatch[]; questions: { text: string; precedent_ids: number[] }[];
} | null> {
  const p = await c.query<{ name: string | null; objectives: string | null }>('select name, objectives from plans where id = $1', [planId]);
  if (!p.rows[0]) return null;
  const f = await c.query<{ n: string }>(
    `select distinct mavat_name n from plan_features where plan_id = $1 and mavat_name is not null limit 80`, [planId]);
  const text = [p.rows[0].name ?? '', p.rows[0].objectives ?? '', ...f.rows.map((r) => r.n)].join(' ');
  const categories = guessCategories(text);
  const seen = new Map<number, PrecedentMatch>();
  for (const category of categories.length ? categories : ['אחר']) {
    for (const m of await findPrecedents(c, { category, text }, 3)) {
      const prev = seen.get(m.id);
      if (!prev || prev.score < m.score) seen.set(m.id, m);
    }
  }
  const precedents = [...seen.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  const qs = new Map<string, number[]>();
  for (const pr of precedents) for (const t of pr.questions_he) qs.set(t, [...(qs.get(t) ?? []), pr.id]);
  return { categories, precedents, questions: [...qs].map(([text, precedent_ids]) => ({ text, precedent_ids })) };
}

// ---------------------------------------------------------------- handing precedents to the analysis

/** Evidence items for the analysis prompt. Ids are PREC:<id>; the model may cite them like any other evidence. */
export function precedentEvidence(rows: PrecedentMatch[]) {
  return rows.map((p) => ({
    id: `PREC:${p.id}`,
    label: `תקדים: ${p.title}`,
    value: {
      ערכאה: p.court, 'מספר הליך': p.case_number, 'תאריך החלטה': p.decision_date ?? p.date_note, תוצאה: OUTCOME_HE[p.outcome],
      הלכה: p.holding_he, תקציר: p.summary_he, 'שאלות לבדיקה': p.questions_he, אימות: VERIFICATION_HE[p.verification],
    },
    source: p.official_url ?? p.source_url,
  }));
}

/** Add to the analysis system prompt when PREC: evidence is given. */
export const PRECEDENT_GUIDANCE = `Some evidence items are precedents (id "PREC:<n>"): published decisions in which objections to similar plans succeeded, partly succeeded, or failed.
- Use a precedent only to suggest which questions to ask and which grounds have worked before. Cite it next to the plan evidence it relates to; never cite a precedent alone as proof about this plan.
- Say how this plan is similar and how it may differ. Do not claim the same outcome will follow.
- Precedents marked "לפי דיווח, דרוש אימות" come from press or NGO reports: say the decision text must be checked before relying on it.
- An outcome "נדחו" is a counter-example: mention it when it shows what did not persuade the committee.
- This is legal research support for professional review, not legal advice.`;

// ---------------------------------------------------------------- loading

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_FILE = path.resolve(here, '../../data/precedents.json');

export function readPrecedentFile(file = DATA_FILE): { captured_at: string; precedents: PrecedentInput[] } {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const p of data.precedents as PrecedentInput[]) {
    if (!p.slug || !p.source_url?.startsWith('https://')) throw new Error(`precedent ${p.slug ?? '?'}: slug and https source_url required`);
    const bad = p.categories.filter((cat) => !(CATEGORIES as readonly string[]).includes(cat));
    if (bad.length || !p.categories.length) throw new Error(`precedent ${p.slug}: unknown categories ${bad.join(', ')}`);
    if (/נזק/.test(p.summary_he + p.holding_he + p.questions_he.join(' '))) throw new Error(`precedent ${p.slug}: use "השפעה אפשרית", not "נזק"`);
  }
  return data;
}

const COLS = ['slug', 'title', 'court', 'forum_level', 'decision_type', 'decision_date', 'date_note', 'case_number', 'official_url', 'source_url',
  'extra_sources', 'source_kind', 'verification', 'verification_note', 'plan_ref', 'place', 'plan_type', 'objector_type', 'outcome',
  'categories', 'tags', 'summary_he', 'holding_he', 'questions_he'] as const;

/** Upsert by slug. Returns the number of rows written. */
export async function loadPrecedents(c: pg.PoolClient, data = readPrecedentFile(), opts: { isFixture?: boolean } = {}): Promise<number> {
  for (const p of data.precedents) {
    const vals = [...COLS.map((k) => p[k]), searchText(p), data.captured_at, !!opts.isFixture];
    await c.query(
      `insert into precedents (${COLS.join(', ')}, search_text, captured_at, is_fixture)
       values (${vals.map((_, i) => `$${i + 1}`).join(', ')})
       on conflict (slug) do update set ${[...COLS.slice(1), 'search_text', 'captured_at', 'is_fixture'].map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = now()`,
      vals);
  }
  return data.precedents.length;
}

/** The same upsert as a SQL migration, so a deploy that runs migrations also loads the library. */
export function seedSql(data = readPrecedentFile()): string {
  const lit = (v: unknown): string => {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return `array[${v.map(lit).join(', ')}]::text[]`;
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return `'${String(v).replaceAll("'", "''")}'`;
  };
  const rows = data.precedents.map((p) => `  (${[...COLS.map((k) => (k === 'extra_sources' || k === 'categories' || k === 'tags' || k === 'questions_he') && !(p[k] as string[]).length ? "'{}'::text[]" : lit(p[k])), lit(searchText(p)), lit(data.captured_at)].join(', ')})`);
  return `-- Generated by \`npm run precedents -w server -- sql\` from server/data/precedents.json. Do not edit by hand.
-- ${DISCLAIMER_HE}
insert into public.precedents (${COLS.join(', ')}, search_text, captured_at) values
${rows.join(',\n')}
on conflict (slug) do update set ${[...COLS.slice(1), 'search_text', 'captured_at'].map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = now();
`;
}
