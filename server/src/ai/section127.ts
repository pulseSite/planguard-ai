/**
 * Section 127 of the Planning and Building Law: plots merged by a plan without the consent of all owners, and not
 * divided again into separate plots (or divided into jointly held plots). An owner who did not agree may demand that the
 * local committee buy their share.
 *
 * Sources do not state "section 127" anywhere, so plans are recognised from what their name and objectives say about the
 * merger. That text is short and often partial: every match is something to verify in the plan's instructions, never a
 * finding that the section applies.
 */

export type Section127Level = 'merge' | 'joint' | 'unstated';
export const SECTION127_LEVELS = ['merge', 'joint', 'unstated'] as const satisfies readonly Section127Level[];

export const SECTION127_LABEL_HE: Record<Section127Level, string> = {
  merge: 'סעיף 127: איחוד ללא הסכמה, בלי חלוקה מחדש',
  joint: 'סעיף 127: איחוד וחלוקה ללא הסכמה, לבדוק מגרשים משותפים',
  unstated: 'סעיף 127: איחוד מגרשים, לא צוין אם בהסכמה',
};

export interface Section127Match {
  level: Section127Level;
  /** The plan's own words that led to the match. */
  quote: string;
  field: 'objectives' | 'name';
}

// "איחוד" as a word of its own (with prefixes), not a cancelled merger and not a reference to an earlier merger drawing.
const MERGE = /(?<![א-ת])(?<!ביטול ה?)(?<!תשריטי? ה?)[ובלהמש]{0,3}אי?חוד(?![א-ת])/g;
const NO_CONSENT = /(?:ללא|בלא|בלי|בהי?עדר|אי[- ])\s*(?:קבלת\s+)?ה?הסכמ|(?:^|[^א-ת])(?:ש|ו)?לא\s+בהסכמ/;
const CONSENT = /(?:^|[^א-ת])ו?בהסכמ|בבעלות\s+(?:אחת|יחיד|אחד)|בעלים\s+(?:יחיד|אחד)/;
const PLOTS = /^[^.;^\n]{0,30}?(?<![א-ת])[בלהוש]{0,2}(?:חלק(?:ות|ה|י)|מגרש(?:ים|י)?|תאי?\s+ה?שטח)(?![א-ת])/;
// A new division of land. "חלוקת שטחי בנייה" and the like divide rights, not plots.
const REDIVISION = /(?<![א-ת])[ובלהמ]{0,3}חי?לוק(?:ה|תם|תן|תו)(?![א-ת])|אי?חוד\s+ו-?\s?חי?לוקת|חי?לוקת\s+(?:ה?חלק|ה?מגרש|ה?קרקע|ה?מקרקעין|תאי?\s)|(?:רה-?\s?)?פרצלציה|פיצול\s+(?:ה?חלק|ה?מגרש)/;
// The source cuts long texts: "איחוד ו" / "איחוד וח" at the very end is the start of "איחוד וחלוקה".
const CUT_REDIVISION = /אי?חוד\s+ו(?:ח[א-ת]{0,3})?\s*$/;

/** Consent is read only close to the merger it describes: other clauses have consents of their own. */
const BEFORE = 40, AFTER = 110;

/** SQL that narrows plans to those whose text can match at all; matchSection127 decides. */
export const section127CandidateSql = (alias = 'p') =>
  `(${alias}.objectives ~ 'אי?חוד' or ${alias}.name ~ 'אי?חוד')`;

export function matchSection127(plan: { name?: string | null; objectives?: string | null }): Section127Match | null {
  const fields = (['objectives', 'name'] as const).map((field) => ({ field, text: String(plan[field] ?? '').replace(/\s+/g, ' ').trim() }));
  const redivided = fields.some((f) => REDIVISION.test(f.text) || CUT_REDIVISION.test(f.text));
  let consent = false;
  let unstated: Section127Match | null = null;
  for (const { field, text } of fields) {
    for (const m of text.matchAll(MERGE)) {
      const end = m.index + m[0].length;
      const near = text.slice(Math.max(0, m.index - BEFORE), end + AFTER);
      const quote = clip(text, m.index, end + AFTER);
      if (NO_CONSENT.test(near)) return { level: redivided ? 'joint' : 'merge', quote, field };
      if (CONSENT.test(near)) consent = true;
      else if (!redivided && PLOTS.test(text.slice(end))) unstated ??= { level: 'unstated', quote, field };
    }
  }
  return consent ? null : unstated;
}

/** Cut at a word boundary so the quote stays readable. */
function clip(text: string, start: number, end: number): string {
  if (end >= text.length) return text.slice(start).trim();
  const cut = text.slice(start, end);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trim()}…`;
}
