/**
 * Law topics: which sections of the Planning and Building Law a plan's own data points at, so that members can filter
 * by section and every scan marks new plans by itself.
 *
 *   s127  plots merged without all owners' consent        s122  land divided again without all owners' consent
 *   s197  compensation: claim window after approval       s188  land set aside for public needs, or no longer (195-196)
 *   s149  relief and non-conforming use (mostly in the committees' own notices)
 *
 * Deterministic: name, objectives, dates, stage and marked land uses only. The texts are short and often partial, so a
 * match is something to verify in the plan's instructions, never a finding that the section applies.
 */
import { matchSection127, SECTION127_LABEL_HE, SECTION127_LEVELS } from './section127.ts';

export const LAW_TOPICS = ['s127', 's122', 's188', 's197', 's149'] as const;
export type LawTopic = (typeof LAW_TOPICS)[number];

/** Levels per topic, strongest first: this is also the order of the filtered list. */
export const LAW_LEVELS = {
  s127: SECTION127_LEVELS,
  s122: ['no_consent', 'unstated'],
  s188: ['explicit', 'rezoned', 'public', 'road'],
  s197: ['approved'],
  s149: ['relief'],
} as const satisfies Record<LawTopic, readonly string[]>;

export const LAW_LABEL_HE: Record<LawTopic, Record<string, string>> = {
  s127: SECTION127_LABEL_HE,
  s122: {
    no_consent: 'סעיף 122: איחוד וחלוקה ללא הסכמה',
    unstated: 'סעיף 122: איחוד וחלוקה, לא צוין אם בהסכמה',
  },
  s188: {
    explicit: 'סעיף 188: התוכנית מזכירה הפקעה',
    rezoned: 'סעיפים 195–196: שטח ציבורי שמשנה ייעוד',
    public: 'סעיף 188: שטח שמיועד לצורכי ציבור',
    road: 'סעיף 188: דרך מוצעת',
  },
  s197: { approved: 'סעיף 197: אושרה, ייתכן שאפשר לתבוע פיצויים' },
  s149: { relief: 'סעיפים 149 ו־151: הקלה או שימוש חורג' },
};

export interface LawTag { level: string; quote?: string; field?: 'name' | 'objectives'; land_use?: string; gazette?: string; until?: string }
export type LawTags = Partial<Record<LawTopic, LawTag>>;

export interface TopicPlan {
  name?: string | null; objectives?: string | null; status?: string | null; stage?: string | null;
  gazette?: string | null; approval_discussion?: string | null; land_uses?: string[];
}

/** Raise when the rules change: every stored plan is then marked again at the next start. */
export const LAW_RULES_VERSION = 1;

/** Section 197(b): three years. Section 119(b): counted from the publication in the official gazette (רשומות). */
export const CLAIM_YEARS = 3;

type Field = 'name' | 'objectives';
interface Hit { quote: string; field: Field }

// The source separates parts of the text with "^".
const SEP = '.;^\\n';
const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();
const fieldsOf = (p: TopicPlan) => (['objectives', 'name'] as const).map((field) => ({ field, text: clean(p[field]) }));

function clip(text: string, start: number, max = 110): string {
  if (start + max >= text.length) return text.slice(start).trim();
  const cut = text.slice(start, start + max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trim()}…`;
}

function find(p: TopicPlan, re: RegExp, ok: (text: string, m: RegExpExecArray) => boolean = () => true): Hit | null {
  for (const { field, text } of fieldsOf(p)) {
    for (const m of text.matchAll(new RegExp(re.source, 'g'))) if (ok(text, m as RegExpExecArray)) return { field, quote: clip(text, m.index) };
  }
  return null;
}

// ---------------------------------------------------------------- section 122

const NO_CONSENT = /(?:ללא|בלא|בלי|בהי?עדר|אי[- ])\s*(?:קבלת\s+)?ה?הסכמ|(?:^|[^א-ת])(?:ש|ו)?לא\s+בהסכמ/;
const CONSENT = /(?:^|[^א-ת])ו?בהסכמ|בבעלות\s+(?:אחת|יחיד|אחד)|בעלים\s+(?:יחיד|אחד)/;
const DIVISION = /(?<![א-ת])(?<!ביטול ה?)(?:[ובלהמש]{0,3}אי?חוד\s+(?:ו\/או\s+|ו\s?-?\s?)?ה?חי?לוק[א-ת]*|[ובלהמ]{0,3}חי?לוקה\s+ו\s?-?אי?חוד|[ובלהמ]{0,3}חי?לוקה\s+(?:מחדש|חדשה)(?!\s+של\s+(?:ה?זכויות|ה?שטחי|ה?ייעודי|ה?יעודי))|(?:רה-?\s?)?פרצלציה|[ובלהמ]{0,3}חי?לוק(?:ה|ת)\s[^.;^]{0,25}?(?:ללא|שלא ב)\s*ה?הסכמ[א-ת]*)/;

export function matchSection122(p: TopicPlan): (Hit & { level: 'no_consent' | 'unstated' }) | null {
  let consent = false;
  let unstated: Hit | null = null;
  for (const { field, text } of fieldsOf(p)) {
    for (const m of text.matchAll(new RegExp(DIVISION.source, 'g'))) {
      const near = text.slice(Math.max(0, m.index - 40), m.index + m[0].length + 80);
      const hit = { field, quote: clip(text, m.index) };
      if (NO_CONSENT.test(near)) return { ...hit, level: 'no_consent' };
      if (CONSENT.test(near)) consent = true;
      else unstated ??= hit;
    }
  }
  return consent || !unstated ? null : { ...unstated, level: 'unstated' };
}

// ---------------------------------------------------------------- sections 188-190, 195-196

const PUBLIC = '(?:ה?דרך|ה?דרכים|שצ(?:"|\'\'|״)?פ|שב(?:"|\'\'|״)?צ|שטח(?:ים)?\\s+(?:ל?ציבורי(?:ים)?|ל?צו?רכי\\s+ציבור|לבנייני\\s+ציבור)|מבני\\s+ציבור|מבנים\\s+ומוסדות|מוסדות\\s+ציבור|בנייני\\s+ציבור)';
const PRIVATE = '(?:מגורים|מסחר|תעסוקה|תעשי|מלאכה|משרדים|מלונאות|תיירות|עירוני|דיור|שפ(?:"|\'\'|״)?פ|פרטי|חקלאי|נופש|אחסנה)';
const LAND = '(?:(?:ה?יי?עוד|אזור|שטח|קרקע|חלק|מגרש|-)\\s*)*';
const REZONE = `יי?עוד[א-ת]*[^${SEP}]{0,60}?(?<![א-ת])`;

const FROM_PUBLIC = new RegExp(`${REZONE}מ-?${LAND}(?:מ-?)?${PUBLIC}[^${SEP}]{0,60}?(?<![א-ת])ל-?${LAND}(?:ל-?)?${PRIVATE}`
  + `|(?<![א-ת])ביטול\\s+(?:ה?חלק\\s+מ)?(?:ה?דרך|ה?הפקע[א-ת]*)(?![א-ת])`);
const EXPROPRIATION = /(?<![א-ת])(?<!(?:ביטול|ללא|בלי|לאחר|אחרי|לפני|ערב|בעק[א-ת]+)\s+ה?)[ובלהמש]{0,3}הפקע(?:ה|ת|ות|תם|תן|תו)(?![א-ת])/;
const TO_PUBLIC = new RegExp(`${REZONE}ל-?${LAND}(?:ל-?)?${PUBLIC}`
  + `|(?<![א-ת])ו?(?:הרחבת|הארכת|התווי?ית|סלילת)\\s+(?:ה?תוואי\\s+)?ה?דר(?:ך|כים)(?![א-ת])`
  + `|(?<![א-ת])ו?(?:הקצאת|הגדלת|קביעת|הפרשת|תוספת)\\s+שטח(?:ים)?\\s+(?:[א-ת]+\\s+){0,2}?ל?צו?רכי\\s+ציבור`);
const FROM_PUBLIC_ANY = new RegExp(`(?<![א-ת])מ-?${LAND}(?:מ-?)?${PUBLIC}`);

export function matchSection188(p: TopicPlan): LawTag | null {
  const explicit = find(p, EXPROPRIATION);
  if (explicit) return { level: 'explicit', ...explicit };
  const rezoned = matchSection196(p);
  if (rezoned) return { level: 'rezoned', ...rezoned };
  // A change from one public use to another takes no private land.
  const pub = find(p, TO_PUBLIC, (_t, m) => !FROM_PUBLIC_ANY.test(m[0]));
  if (pub) return { level: 'public', ...pub };
  const road = (p.land_uses ?? []).find((n) => /דרך\s+מוצעת|הרחבת\s+דרך/.test(n));
  return road ? { level: 'road', land_use: road } : null;
}

/** Land set aside for public needs that is given another use: former owners may have rights if it was expropriated. */
export const matchSection196 = (p: TopicPlan): Hit | null => find(p, FROM_PUBLIC);

// ---------------------------------------------------------------- sections 149, 151

/** "הרכבת הקלה" is the light rail, not a relief. */
export const withoutLightRail = (s: string) => s.replace(/ה?רכבת\s+ה?קלה/g, 'רק"ל');
const RELIEF = /(?<![א-ת])(?<!(?:לא|אין)\s[^.;^]{0,40})(?<!(?:ביטול|ללא|לייתר את)\s+ה?)[ובלהמש]{0,3}(?:הקל(?:ה|ות|ת)|שימוש(?:ים)?\s+חורג(?:ים)?)(?![א-ת])/;

export const matchSection149 = (p: TopicPlan): Hit | null =>
  find({ name: withoutLightRail(clean(p.name)), objectives: withoutLightRail(clean(p.objectives)) }, RELIEF);

/**
 * SQL for the sections a local committee's notice points at, from its type and description (columns of `alias`).
 * The notices are short lines of a fixed kind, so plain patterns are enough.
 */
export const noticeLawSql = (alias = 'n') => {
  const t = `regexp_replace(coalesce(${alias}.doc_type, '') || ' ' || coalesce(${alias}.description, ''), 'רכבת ה?קלה', '', 'g')`;
  return `array_remove(array[
    case when ${t} ~ '(הקלה|הקלות|שימוש חורג)' then 's149' end,
    case when ${t} ~ 'הפקע' then 's188' end,
    case when ${t} ~ 'חלוקה.{0,20}(ללא|שלא ב) ?הסכמ' then 's122' end], null)`;
};
export const NOTICE_TOPICS = ['s149', 's188', 's122'] as const satisfies readonly LawTopic[];

// ---------------------------------------------------------------- section 197

const APPROVED_STATUS = 'אישור';
const APPROVED_STAGE = /^(?:פרסום אישור|התכנית אושרה|סיום טיפול)$/;

export function addYears(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${y + years}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Plans approved on or after this date may still have an open claim window. */
export const claimWindowStart = (today: string) => addYears(today, -CLAIM_YEARS);

/**
 * The gazette publication of the approval, or null when the source's gazette date may still be that of the deposit:
 * the source keeps one gazette date and replaces it when the approval is published.
 */
export function approvalGazette(p: TopicPlan): string | null {
  if (p.status !== APPROVED_STATUS || !APPROVED_STAGE.test(p.stage ?? '') || !p.gazette) return null;
  return p.approval_discussion && p.gazette < p.approval_discussion ? null : p.gazette;
}

// ---------------------------------------------------------------- all topics

export function lawTags(p: TopicPlan): LawTags {
  const out: LawTags = {};
  const s127 = matchSection127(p);
  if (s127) out.s127 = s127;
  const s122 = matchSection122(p);
  if (s122) out.s122 = s122;
  const s188 = matchSection188(p);
  if (s188) out.s188 = s188;
  const s149 = matchSection149(p);
  if (s149) out.s149 = { level: 'relief', ...s149 };
  const gazette = approvalGazette(p);
  if (gazette) out.s197 = { level: 'approved', gazette, until: addYears(gazette, CLAIM_YEARS) };
  return out;
}
