import { fmtNum } from '../lib/format';
import type { RadarFilters } from './Radar';

export type LawTopic = 's127' | 's122' | 's188' | 's197' | 's149';

/** The sections one can filter by, in the order shown. `levels` follow the server's order, strongest match first. */
const SECTIONS: { key: LawTopic; section: string; title: string; about: string; levels?: [string, string][] }[] = [
  { key: 's127', section: '127', title: 'איחוד מגרשים',
    about: 'תוכניות שבהן לפי המאגר יש איחוד מגרשים שעשוי להיות קשור לסעיף 127. ההתאמה החזקה ביותר ראשונה. דרוש אימות בתקנון',
    levels: [['merge', 'איחוד ללא הסכמה, בלי חלוקה מחדש'], ['joint', 'איחוד וחלוקה ללא הסכמה'], ['unstated', 'איחוד, לא צוין אם בהסכמה']] },
  { key: 's122', section: '122', title: 'איחוד וחלוקה',
    about: 'תוכניות שמחלקות מחדש מגרשים. הסעיף חל כשלא כל הבעלים הסכימו. דרוש אימות בתקנון ובטבלת ההקצאה',
    levels: [['no_consent', 'ללא הסכמת כל הבעלים'], ['unstated', 'לא צוין אם בהסכמה']] },
  { key: 's188', section: '188–196', title: 'הפקעה',
    about: 'תוכניות שמייעדות שטח לצורכי ציבור, או משנות ייעוד של שטח ציבורי. המאגר לא מציין אם הקרקע פרטית או אם הופקעה בפועל. דרוש אימות',
    levels: [['explicit', 'התוכנית מזכירה הפקעה'], ['rezoned', 'שטח ציבורי שמשנה ייעוד (195–196)'], ['public', 'שטח שמיועד לצורכי ציבור'], ['road', 'דרך מוצעת']] },
  { key: 's197', section: '197', title: 'פיצויים',
    about: 'תוכניות שאושרו בשלוש השנים האחרונות, ולכן ייתכן שעוד אפשר לתבוע פיצויים. המועד הקרוב ביותר ראשון. המאגר לא מראה אם הייתה ירידת ערך. דרוש אימות' },
  { key: 's149', section: '149 ו־151', title: 'הקלות',
    about: 'תוכניות שמזכירות הקלה או שימוש חורג. רוב ההקלות מתפרסמות רק באתרי הוועדות המקומיות. דרוש אימות' },
];
const byKey = (k?: LawTopic) => SECTIONS.find((s) => s.key === k);

export const lawAbout = (k: LawTopic) => byKey(k)!.about;
export const lawShort = (k: string) => byKey(k as LawTopic)?.section ?? '';

/** One button per section of the law. The number is how many plans it lists. */
export function LawButtons(props: { stats: any; active?: LawTopic; onPick: (k: LawTopic | undefined) => void }) {
  return (
    <div className="law-filter" role="group" aria-labelledby="law-filter-h">
      <h3 id="law-filter-h">לפי סעיף בחוק התכנון והבנייה</h3>
      <div className="law-buttons">
        {SECTIONS.map((s) => (
          <button key={s.key} className="law-btn" aria-pressed={props.active === s.key} onClick={() => props.onPick(props.active === s.key ? undefined : s.key)}>
            <span><span className="sr-only">סעיף </span><b>{s.section}</b> {s.title}</span>
            <span className="num">{props.stats?.law ? fmtNum(props.stats.law[s.key]) : '…'}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Narrowing inside the chosen section: kind of match, and plans before or after approval. */
export function LawOptions(props: { filters: RadarFilters; setFilters: (f: (p: RadarFilters) => RadarFilters) => void }) {
  const { filters, setFilters } = props;
  const s = byKey(filters.law);
  if (!s) return null;
  return (
    <>
      {s.levels && <>
        <label className="sr-only" htmlFor="f-law-level">סוג ההתאמה</label>
        <select id="f-law-level" value={filters.lawLevel ?? ''} onChange={(e) => setFilters((f) => ({ ...f, lawLevel: e.target.value || undefined }))}>
          <option value="">כל הסוגים</option>
          {s.levels.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </>}
      {s.key !== 's197' && !filters.inDeposit && !filters.approaching && <>
        <label className="sr-only" htmlFor="f-law-stage">שלב התוכנית</label>
        <select id="f-law-stage" value={filters.lawApproved ? 'approved' : 'open'} onChange={(e) => setFilters((f) => ({ ...f, lawApproved: e.target.value === 'approved' }))}>
          <option value="open">לפני אישור, עוד אפשר לפעול</option>
          <option value="approved">תוכניות שאושרו</option>
        </select>
      </>}
    </>
  );
}
