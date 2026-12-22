/**
 * Legal checks: every plan is read against the provisions of Israeli planning law that its own data shows may apply
 * (חוק התכנון והבנייה and its schedules, חוק שמירת הסביבה החופית, חוק העתיקות, תקנות תסקירי השפעה על הסביבה,
 * and the Planning Administration's guide for public allocations).
 *
 * Deterministic and pure: the checks look only at the evidence list the analysis already builds (plan fields, dates,
 * quantities, land uses and marks), so every result cites evidence ids and the section it rests on. Results are
 * "possible gap" (the data points at something the law requires that may be missing or wrong), "verify" (the provision
 * applies; the data cannot show whether it was met) or "info" (a right or a time limit worth knowing). Nothing here says
 * a plan complies or breaches the law: it is research support for professional review, never legal advice.
 *
 * The provisions are handed to the AI analysis as evidence LAW:<slug>, the same way precedents are (PREC:<id>).
 */

import { israelDate } from '../lib/time.ts';
import { matchSection127, type Section127Level } from './section127.ts';
import { addYears, approvalGazette, CLAIM_YEARS, matchSection122, matchSection149, matchSection196, withoutLightRail } from './lawTopics.ts';

export interface Evidence { id: string; label: string; value: unknown; source: string }

export const LAW_DISCLAIMER_HE = 'בדיקה אוטומטית מול הוראות חוק שנראה מנתוני התוכנית שהן עשויות לחול. זה חומר עזר לבדיקה מקצועית ואינו ייעוץ משפטי. היעדר ממצא אינו אומר שהתוכנית תקינה.';

/** Where the provision text was read. Captured 2026-12-21 (sections 110, 112, 119, 122, 127, 149-151 and 188-200: 2026-12-22); check against the official text before relying on it. */
export const LAW_SOURCES = {
  planning: {
    name: 'חוק התכנון והבנייה, התשכ"ה–1965',
    url: 'https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%94%D7%AA%D7%9B%D7%A0%D7%95%D7%9F_%D7%95%D7%94%D7%91%D7%A0%D7%99%D7%94',
    verification: 'נקרא בנוסח המשולב בספר החוקים הפתוח (ויקיטקסט), מעודכן עד תיקוני התשפ"ו. לאמת מול הנוסח הרשמי לפני הסתמכות.',
  },
  coastal: {
    name: 'חוק שמירת הסביבה החופית, התשס"ד–2004',
    url: 'https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%A9%D7%9E%D7%99%D7%A8%D7%AA_%D7%94%D7%A1%D7%91%D7%99%D7%91%D7%94_%D7%94%D7%97%D7%95%D7%A4%D7%99%D7%AA',
    verification: 'נקרא בנוסח המשולב בספר החוקים הפתוח (ויקיטקסט). לאמת מול הנוסח הרשמי לפני הסתמכות.',
  },
  antiquities: {
    name: 'חוק העתיקות, התשל"ח–1978',
    url: 'https://he.wikisource.org/wiki/%D7%97%D7%95%D7%A7_%D7%94%D7%A2%D7%AA%D7%99%D7%A7%D7%95%D7%AA',
    verification: 'נקרא בנוסח המשולב בספר החוקים הפתוח (ויקיטקסט). לאמת מול הנוסח הרשמי לפני הסתמכות.',
  },
  eia: {
    name: 'תקנות התכנון והבנייה (תסקירי השפעה על הסביבה), התשס"ג–2003',
    url: 'https://he.wikisource.org/wiki/%D7%AA%D7%A7%D7%A0%D7%95%D7%AA_%D7%94%D7%AA%D7%9B%D7%A0%D7%95%D7%9F_%D7%95%D7%94%D7%91%D7%A0%D7%99%D7%94_(%D7%AA%D7%A1%D7%A7%D7%99%D7%A8%D7%99_%D7%94%D7%A9%D7%A4%D7%A2%D7%94_%D7%A2%D7%9C_%D7%94%D7%A1%D7%91%D7%99%D7%91%D7%94)',
    verification: 'נקרא בנוסח המשולב בספר החוקים הפתוח (ויקיטקסט). לאמת מול הנוסח הרשמי לפני הסתמכות.',
  },
  allocation: {
    name: 'מנהל התכנון: מדריך להקצאת שטחים לצורכי ציבור (הנחיה מקצועית, לא חוק)',
    url: 'https://www.gov.il/files/iplan/madrih/146/',
    verification: 'הנחיה מקצועית של מנהל התכנון באתר gov.il. אינה חוק; מוסדות התכנון נוהגים להסתמך עליה.',
  },
  objection_service: {
    name: 'מנהל התכנון: שירות הגשת התנגדות לתוכנית',
    url: 'https://www.gov.il/he/service/filing-objection',
    verification: 'דף שירות רשמי באתר gov.il.',
  },
  compensation_service: {
    name: 'gov.il: בקשה להארכת מועד להגשת תביעת פיצויים לפי סעיף 197(ב)',
    url: 'https://www.gov.il/he/service/request-for-extension-compensation-claim',
    verification: 'דף שירות רשמי באתר gov.il.',
  },
} as const;
type SourceKey = keyof typeof LAW_SOURCES;

export type LegalStatus = 'possible_gap' | 'verify' | 'info';
export const LEGAL_STATUS_HE: Record<LegalStatus, string> = { possible_gap: 'פער אפשרי', verify: 'דרוש אימות', info: 'לידיעה' };

export interface LegalProvision {
  slug: string;
  source: SourceKey;
  section: string;        // e.g. 'סעיף 102'
  anchor?: string;        // section anchor on the source page
  title: string;
  requirement_he: string; // what the provision says, in plain Hebrew (a summary, not a quote)
}

export interface LegalResult {
  slug: string; law: string; section: string; title: string; requirement_he: string;
  status: LegalStatus; status_he: string;
  finding_he: string;        // what this plan's data shows
  recommendation_he: string; // what to do or check
  evidence_refs: string[];   // plan evidence ids this result rests on (never empty)
  source_url: string; verification_he: string;
}

// ---------------------------------------------------------------- the provisions

export const PROVISIONS: LegalProvision[] = [
  // First on purpose: the users asked for section 127 cases to stand out.
  { slug: 'merge-without-consent-127', source: 'planning', section: 'סעיף 127', anchor: 'סעיף_127', title: 'איחוד מגרשים בלי הסכמת כל הבעלים',
    requirement_he: 'הסעיף חל כשמגרשים אוחדו לפי תוכנית בלי הסכמת כל הבעלים, ולא חולקו שוב למגרשים נפרדים, או חולקו (כולם או חלקם) למגרשים משותפים. בעל מגרש שלא הסכים לאיחוד זכאי לתבוע מהוועדה המקומית שתרכוש את חלקו. הוועדה רשאית לקבוע לו בהודעה מועד של שישה חודשים לפחות להגשת התביעה, ומי שלא הגיש במועד מאבד את הזכות. זכויות שכירות וזכויות מעבר שהיו לפני האיחוד נשמרות, אלא אם התוכנית קובעת אחרת.' },
  { slug: 'objection-period', source: 'planning', section: 'סעיף 102', anchor: 'סעיף_102', title: 'המועד להגשת התנגדות',
    requirement_he: 'התנגדות מוגשת תוך חודשיים מפרסום ההודעה על ההפקדה. מוסד התכנון רשאי לקבוע תקופה ארוכה יותר, עד שלושה חודשים. המועד נספר מהפרסום המאוחר מבין הפרסומים בעיתון.' },
  { slug: 'deposit-publication', source: 'planning', section: 'סעיף 89', anchor: 'סעיף_89', title: 'פרסום ההודעה על ההפקדה',
    requirement_he: 'הודעה על הפקדה מתפרסמת ברשומות ובעיתון, תוך 15 ימים מההחלטה על ההפקדה או ממילוי תנאי ההפקדה (המאוחר מביניהם). היא מתפרסמת גם במשרדי הרשויות המקומיות שבתחום התוכנית ועל לוחות המודעות בשכונות הנוגעות בדבר.' },
  { slug: 'deposit-approaching', source: 'planning', section: 'סעיף 89', anchor: 'סעיף_89', title: 'בדרך להפקדה: אחרי ההחלטה ולפני הפרסום',
    requirement_he: 'אחרי שמוסד התכנון החליט להפקיד תוכנית, ההודעה על ההפקדה מתפרסמת בתוך 15 ימים מההחלטה או ממילוי התנאים להפקדה, המאוחר מביניהם. רק מהפרסום נספרת תקופת ההתנגדות.' },
  { slug: 'who-may-object', source: 'planning', section: 'סעיפים 100 ו־103', anchor: 'סעיף_100', title: 'מי רשאי להתנגד ולאן מגישים',
    requirement_he: 'כל מעוניין בקרקע, בבניין או בכל פרט תכנוני אחר שרואה עצמו נפגע רשאי להתנגד. רשאים גם ועדה מקומית ורשות מקומית שהתוכנית בתחומן או גובלת בהן, וגופים ציבוריים שאושרו בצו. תוכנית בסמכות מחוזית: מגישים לוועדה המחוזית ועותק לוועדה המקומית; תוכנית בסמכות מקומית: לוועדה המקומית ועותק לוועדה המחוזית.' },
  { slug: 'hearing-after-change', source: 'planning', section: 'סעיף 106(ב)', anchor: 'סעיף_106', title: 'זכות להישמע כשקבלת התנגדות משנה את התוכנית',
    requirement_he: 'מוסד התכנון רשאי לקבל התנגדות ולשנות את התוכנית. אם קבלת התנגדות עלולה לפגוע במי שרשאי להתנגד, אסור להכריע לפני שניתנה לו הזדמנות להשמיע טענותיו.' },
  { slug: 'early-notice-77-78', source: 'planning', section: 'סעיפים 77–78', anchor: 'סעיף_77', title: 'הודעה על הכנת תוכנית ותנאים בתקופת ביניים',
    requirement_he: 'מוסד התכנון רשאי לפרסם הודעה על הכנת תוכנית, ולקבוע תנאים להיתרי בנייה ולחלוקת קרקע בתחומה. התנאים בתוקף עד ההפקדה ולכל היותר שלוש שנים, עם אפשרות הארכה מנימוקים מיוחדים. מי שרואה עצמו נפגע מהתנאים רשאי לערור (על ועדה מקומית לוועדת הערר, על ועדה מחוזית למועצה הארצית).' },
  { slug: 'mature-trees', source: 'planning', section: 'סעיף 83ג', anchor: 'סעיף_83ג', title: 'שמירה על עצים בוגרים',
    requirement_he: 'בתשריט של תוכנית שאפשר להוציא מכוחה היתרים יש לסמן את העצים הבוגרים (גובה 2 מ\' לפחות וקוטר גזע 10 ס"מ לפחות בגובה 130 ס"מ). מוסד התכנון לא יאשר את התוכנית לפני שבחן את הצורך לשמור עליהם, ובסוגי תוכניות שנקבעו בתקנות (התשע"ה–2015) עליו להתייעץ עם פקיד היערות.' },
  { slug: 'local-authority-62a', source: 'planning', section: 'סעיף 62א', anchor: 'סעיף_62א', title: 'תוכנית בסמכות ועדה מקומית',
    requirement_he: 'ועדה מקומית מוסמכת לאשר רק תוכנית שכל נושאיה נמנים ברשימה הסגורה שבסעיף 62א (למשל איחוד וחלוקה בלי שינוי בשטח הכולל של כל ייעוד, הרחבת דרך בתוואי מאושר, הגדלת שטחים לצורכי ציבור). נושא שאינו ברשימה מחייב את סמכות הוועדה המחוזית.' },
  { slug: 'agricultural-land', source: 'planning', section: 'התוספת הראשונה, סעיף 6', anchor: 'תוספת_1_פרט_6', title: 'קרקע חקלאית ושטחים פתוחים',
    requirement_he: 'תוכנית מקומית או מפורטת החלה על קרקע חקלאית שתוכנית המתאר המחוזית מייעדת לחקלאות או לשטח פתוח לא תאושר אלא באישור הוועדה לשמירה על קרקע חקלאית ושטחים פתוחים (או בחריגים שבסעיף).' },
  { slug: 'coastal-environment', source: 'planning', section: 'התוספת השנייה, סעיף 4; חוק שמירת הסביבה החופית, סעיף 2', anchor: 'תוספת_2_פרט_4', title: 'תוכנית בסביבה החופית',
    requirement_he: 'לא תופקד ולא תאושר תוכנית החלה בתחום הסביבה החופית (300 מ\' מקו החוף של הים התיכון, ים סוף או הכנרת) אלא באישור הוועדה לשמירת הסביבה החופית, או אם היא תוכנית מפורטת שמקיימת תוכנית מתאר שהוועדה אישרה. בתחום חוף הים (100 מ\') ובהקלות גובה בסביבה החופית נדרש אישור הוועדה גם להקלות.' },
  { slug: 'antiquities', source: 'antiquities', section: 'סעיף 29', title: 'עבודות באתר עתיקות',
    requirement_he: 'באתר עתיקות אסור לבנות, לסלול, להקים מתקן, לחפור, לקדוח או לנטוע, וגם להקים בניינים או קירות בנכס הגובל באתר, אלא באישור בכתב של מנהל רשות העתיקות ובהתאם לתנאיו.' },
  { slug: 'eia', source: 'eia', section: 'תקנות 2–4', title: 'תסקיר השפעה על הסביבה',
    requirement_he: 'תסקיר הוא חובה בתוכנית שעוסקת בתחנת כוח (למעט מתקן סולארי עד 750 דונם), שדה תעופה, נמל, מעגנה, בית זיקוק, אתר לפסולת מסוכנת או ייבוש שטחים בים. מוסד התכנון רשאי לדרוש תסקיר גם בתוכנית שעשויה להשפיע השפעה ניכרת: אזור תעשייה מזהמת, קו מתח עליון או על־עליון, מרכז תחבורה עתיר פעילות, כרייה או חציבה, או אזור רגיש כמו חוף, ים או נחל, לאחר שמיעת היועץ הסביבתי.' },
  { slug: 'expropriation', source: 'planning', section: 'סעיפים 188 ו־190(א)(1)', anchor: 'סעיף_188', title: 'הפקעה לצורכי ציבור',
    requirement_he: 'ועדה מקומית רשאית להפקיע מקרקעין שהתוכנית ייעדה לצורכי ציבור (דרכים, גנים, מבני חינוך, דת ותרבות ועוד). בהפקעה לגנים, נופש וספורט ומבני ציבור אפשר להפקיע עד ארבע עשיריות מהמגרש בלי פיצוי, אך אין להפקיע חלק ממגרש אם כתוצאה מכך יפחת שווי יתרת המגרש.' },
  { slug: 'rezoned-public-land-195-196', source: 'planning', section: 'סעיפים 195 ו־196', anchor: 'סעיף_196', title: 'שטח שהופקע ומשנה ייעוד',
    requirement_he: 'אם קרקע הופקעה בלי תשלום פיצויים וייעודה שונה לייעוד שאי אפשר להפקיע עבורו בלי פיצויים, הוועדה המקומית משלמת פיצויים למי שהיה זכאי להם בזמן ההפקעה, או מחזירה לו את הקרקע אם רצה בכך (סעיף 196). אם הקרקע הופקעה בתשלום או נרכשה בהסכם וייעודה שונה, אפשר למכור אותה רק אחרי הודעה לבעלים הקודם או למי שבא במקומו. מי שקיבל את ההודעה רשאי לקנות את הקרקע בתוך 30 ימים (סעיף 195).' },
  { slug: 'appeal-110-112', source: 'planning', section: 'סעיפים 110 ו־112', anchor: 'סעיף_110', title: 'ערר על החלטה לאשר או לדחות תוכנית',
    requirement_he: 'החלטה של ועדה מחוזית: מי שהתנגדותו נדחתה, מי שהשמיע טענות לפי סעיף 106(ב) ומגיש התוכנית יכולים לערור למועצה הארצית רק ברשות יושב ראש הוועדה המחוזית. את בקשת הרשות מגישים בתוך 15 ימים מקבלת ההחלטה, ואת הערר בתוך 30 ימים מקבלת הרשות. ועדה מקומית או רשות מקומית הנוגעת בדבר עוררת בלי צורך ברשות, בתוך 30 ימים מקבלת ההחלטה. החלטה של ועדה מקומית: עוררים לוועדת הערר בתוך 15 ימים מקבלת ההחלטה, ובוועדה מקומית עצמאית נדרשת קודם רשות.' },
  { slug: 'reparcelling', source: 'planning', section: 'סעיף 122', anchor: 'סעיף_122', title: 'איחוד וחלוקה בלי הסכמת הבעלים',
    requirement_he: 'בחלוקה בלי הסכמת כל הבעלים: כל מגרש חדש יהיה קרוב ככל האפשר למגרש הקודם; שוויו היחסי יהיה ככל האפשר כשווי היחסי של המגרש הקודם; ומי שקיבל פחות זכאי לתשלום איזון מהוועדה המקומית (ומי שקיבל יותר חייב בו).' },
  { slug: 'relief-limits', source: 'planning', section: 'סעיפים 149 ו־151', anchor: 'סעיף_151', title: 'הקלה: פרסום, הודעה לשכנים ומה אסור',
    requirement_he: 'לפני הקלה או שימוש חורג יש לפרסם בעיתון, להציב הודעה בחזית הנכס ולמסור הודעה לבעלים ולמחזיקים בנכס ובנכסים הגובלים; התנגדויות תוך 15 ימים. לפי סעיף 151(ב)(1), נושאי הקלה לא יכללו הוספת שטחי בנייה, יחידות דיור או קומות (חלים חריגים, למשל לפי סעיף 147(ב)).' },
  { slug: 'compensation-197', source: 'planning', section: 'סעיפים 197 ו־200', anchor: 'סעיף_197', title: 'פיצויים על פגיעה מתוכנית',
    requirement_he: 'מי שמקרקעיו בתחום התוכנית או גובלים בה נפגעו ממנה (שלא בהפקעה) זכאי לפיצויים מהוועדה המקומית. התביעה מוגשת תוך שלוש שנים מתחילת תוקף התוכנית, והיום הקובע הוא יום פרסום האישור ברשומות (סעיף 119(ב)); שר הפנים רשאי להאריך מטעמים מיוחדים. לפי סעיף 200, פגיעה מסוגים מסוימים שאינה עוברת את תחום הסביר אינה מזכה בפיצוי.' },
  { slug: 'public-allocation', source: 'allocation', section: 'מדריך הקצאות לצורכי ציבור', title: 'שטחי ציבור מול תוספת דיור',
    requirement_he: 'לפי המדריך, תוכנית שמוסיפה יחידות דיור צריכה לבחון את הצורך בשטחים לצורכי ציבור (מבני ציבור ושטחים פתוחים) לאוכלוסייה החדשה, ולהקצות אותם או להסביר היכן הצורך מסופק.' },
];

const BY_SLUG = new Map(PROVISIONS.map((p) => [p.slug, p]));

// ---------------------------------------------------------------- reading the plan's evidence

const dateHe: Record<string, string> = {
  newspaper_publication: 'פרסום בעיתונים', gazette_publication: 'פרסום ברשומות', objection_deadline: 'מועד אחרון להתנגדויות',
  deposit_discussion: 'דיון בהפקדה', last_deposit: 'הפקדה אחרונה', approval_discussion: 'דיון באישור',
};

interface Ctx {
  ev: Evidence[];
  text: string; // fields + land uses + marks
  status: string; stage: string; kind: string; committee: string;
  dates: Record<string, string>;
  today: string;
  qty: Record<string, number>;
  area: number | null;
  /** Evidence ids whose label or value matches. */
  cite: (re: RegExp, prefixes?: string[]) => string[];
  has: (id: string) => boolean;
}

const flat = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? Object.values(v as Record<string, unknown>).map(flat).join(' ') : String(v));

function context(ev: Evidence[], today: string): Ctx {
  const get = (id: string) => ev.find((e) => e.id === id)?.value;
  const textOf = (e: Evidence) => `${e.label} ${flat(e.value)}`;
  const textual = ev.filter((e) => /^(F:name|F:objectives|L:|E:)/.test(e.id));
  const dates: Record<string, string> = {};
  const qty: Record<string, number> = {};
  for (const e of ev) {
    if (e.id.startsWith('D:') && typeof e.value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.value)) dates[e.id.slice(2)] = e.value.slice(0, 10);
    if (e.id.startsWith('Q:')) { const n = Number((e.value as { כמות?: unknown })?.כמות ?? e.value); if (Number.isFinite(n)) qty[e.id.slice(2)] = n; }
  }
  const area = Number(get('F:area'));
  return {
    ev, text: textual.map(textOf).join(' \n '),
    status: String(get('F:status') ?? ''), stage: String(get('F:stage') ?? ''), kind: String(get('F:authority') ?? ''), committee: String(get('F:committee') ?? ''),
    dates, today, qty, area: Number.isFinite(area) && area > 0 ? area : null,
    cite: (re, prefixes = ['F:name', 'F:objectives', 'L:', 'E:']) =>
      ev.filter((e) => prefixes.some((p) => e.id.startsWith(p)) && re.test(textOf(e))).map((e) => e.id),
    has: (id) => ev.some((e) => e.id === id),
  };
}

/** A whole Hebrew word (with an optional one-letter prefix), for short words that would otherwise match inside others (עץ in יועץ). */
const word = (w: string) => `(?:^|[^א-ת])[והבלמשכ]?${w}(?=[^א-ת]|$)`;
const ids = (...xs: (string | false | null | undefined | string[])[]) => [...new Set(xs.flat().filter((x): x is string => !!x))];

export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const heDate = (iso: string) => { const [y, m, d] = iso.split('-'); return `${Number(d)}.${Number(m)}.${y}`; };
const isApproved = (c: Ctx) => /אושרה|פרסום אישור|מתן תוקף|בתוקף/.test(`${c.stage} ${c.status}`);
// "במילוי תנאים להפקדה" (decided to deposit, conditions pending) is not yet deposited: no objection period runs.
const isApproaching = (c: Ctx) => /במילוי תנאים להפקדה/.test(c.status);
const isDeposited = (c: Ctx) => !isApproved(c) && !isApproaching(c) && (/הפקדה/.test(c.status) || /פרסום הפקדה/.test(c.stage) || !!c.dates.objection_deadline);
const isEarly = (c: Ctx) => /77\/78|77 ו-?78/.test(c.status);
const isNationalHousing = (c: Ctx) => /ותמ"?ל|תמ"?ל|ות"?ל/.test(`${c.kind} ${c.committee}`);

const planText = (c: Ctx) => {
  const get = (id: string) => c.ev.find((e) => e.id === id)?.value as string | undefined;
  return { name: get('F:name'), objectives: get('F:objectives') };
};

type Check = (c: Ctx) => Omit<LegalResult, 'slug' | 'law' | 'section' | 'title' | 'requirement_he' | 'status_he' | 'source_url' | 'verification_he'> | null;

// ---------------------------------------------------------------- the checks

const CHECKS: Record<string, Check> = {
  'objection-period': (c) => {
    if (!isDeposited(c)) return null;
    const pub = c.dates.newspaper_publication, dl = c.dates.objection_deadline;
    const refs = ids('F:status', c.has('F:stage') && 'F:stage', pub && 'D:newspaper_publication', dl && 'D:objection_deadline');
    if (isNationalHousing(c)) return { status: 'verify', evidence_refs: refs,
      finding_he: 'נראה שזו תוכנית של ועדה ארצית לדיור או לתשתיות, שבה מועדי ההתנגדות נקבעים בחוק אחר ועשויים להיות שונים.',
      recommendation_he: 'לבדוק את המועד בהודעת ההפקדה הרשמית של התוכנית. המועד: דרוש אימות.' };
    if (pub && dl) {
      const min = addMonths(pub, 2), max = addMonths(pub, 3);
      if (dl < min) return { status: 'possible_gap', evidence_refs: refs,
        finding_he: `במאגר: ${dateHe.newspaper_publication} ${heDate(pub)}, ומועד אחרון להתנגדויות ${heDate(dl)}. זה פחות מחודשיים מהפרסום, קצר מהמינימום שבסעיף 102.`,
        recommendation_he: 'לבדוק את ההודעה הרשמית ואת מועד הפרסום המאוחר בעיתון. אם המועד אכן קצר מחודשיים, אפשר לבקש מהוועדה לתקן את המועד ולציין זאת בהתנגדות כטענת הליך.' };
      if (dl > max) return { status: 'verify', evidence_refs: refs,
        finding_he: `במאגר: ${dateHe.newspaper_publication} ${heDate(pub)}, ומועד אחרון ${heDate(dl)}, יותר משלושה חודשים אחרי. ייתכן שהיה פרסום מאוחר יותר או הוראה אחרת.`,
        recommendation_he: 'לאמת את המועד מול ההודעה הרשמית. לא לדחות את ההגשה על סמך המועד שבמאגר.' };
      return { status: 'verify', evidence_refs: refs,
        finding_he: `במאגר: ${dateHe.newspaper_publication} ${heDate(pub)}, ומועד אחרון ${heDate(dl)}. זה בטווח של סעיף 102 (חודשיים עד שלושה חודשים).`,
        recommendation_he: 'המועד: דרוש אימות מול ההודעה הרשמית על ההפקדה, כי הוא נספר מהפרסום המאוחר בעיתון. מומלץ להגיש כמה ימים לפני המועד.' };
    }
    return { status: 'verify', evidence_refs: refs,
      finding_he: pub ? `במאגר יש ${dateHe.newspaper_publication} (${heDate(pub)}) אבל אין מועד אחרון להתנגדויות.` : 'התוכנית בהפקדה, אבל במאגר אין תאריך פרסום בעיתון שממנו נספר המועד.',
      recommendation_he: pub ? `חישוב גס: 60 ימים מהפרסום הם ${heDate(addDays(pub, 60))}, וחודשיים (לשון סעיף 102) הם ${heDate(addMonths(pub, 2))}, אם זה הפרסום המאוחר ולא נקבעה הארכה. המועד: דרוש אימות מול ההודעה הרשמית. מומלץ להגיש עד המוקדם מביניהם.` : 'לברר את תאריך הפרסום האחרון בעיתון ואת המועד שנקבע, בהודעת ההפקדה הרשמית.' };
  },

  'deposit-publication': (c) => {
    if (!isDeposited(c)) return null;
    const missing = ['newspaper_publication', 'gazette_publication'].filter((k) => !c.dates[k]);
    const refs = ids('F:status', ...['newspaper_publication', 'gazette_publication', 'deposit_discussion'].filter((k) => c.dates[k]).map((k) => `D:${k}`));
    const dd = c.dates.deposit_discussion, np = c.dates.newspaper_publication;
    const late = dd && np && (Date.parse(np) - Date.parse(dd)) / 864e5 > 15;
    return { status: 'verify', evidence_refs: refs,
      finding_he: [
        missing.length ? `במאגר חסר: ${missing.map((k) => dateHe[k]).join(' ו')}.` : `במאגר: ${dateHe.newspaper_publication} ${heDate(np!)}, ${dateHe.gazette_publication} ${heDate(c.dates.gazette_publication!)}.`,
        late ? `הפרסום בעיתון (${heDate(np!)}) מאוחר ביותר מ־15 ימים מהדיון בהפקדה (${heDate(dd!)}). זה תקין אם תנאי ההפקדה מולאו מאוחר יותר, ולכן דרוש בירור.` : '',
      ].filter(Boolean).join(' '),
      recommendation_he: 'לבדוק שההודעה פורסמה ברשומות, בעיתונים, במשרדי הרשות המקומית ועל לוחות המודעות בשכונה. פגם בפרסום שפגע באפשרות להתנגד הוא טענה שהתקבלה בעבר, אבל צריך לתעד אותו.' };
  },

  'who-may-object': (c) => (isDeposited(c) ? { status: 'info', evidence_refs: ids('F:status', c.has('F:committee') && 'F:committee'),
    finding_he: `התוכנית בשלב הפקדה${c.committee ? `, בוועדה: ${c.committee}` : ''}.`,
    recommendation_he: 'מי שיש לו עניין בקרקע או בבניין בתחום התוכנית או לידה רשאי להתנגד. אפשר גם לפנות לרשות המקומית או לגוף ציבורי מאושר (למשל ארגון סביבה) שיגיש התנגדות. מגישים למוסד שהפקיד את התוכנית ועותק למוסד השני. בתוכניות של מנהל התכנון אפשר להגיש באתר השירות הממשלתי, עם תצהיר עורך דין לאימות העובדות.' } : null),

  'hearing-after-change': (c) => (isDeposited(c) || /התנגדויות|דיון/.test(c.stage) ? { status: 'info', evidence_refs: ids('F:status', c.has('F:stage') && 'F:stage'),
    finding_he: 'התוכנית בשלב שבו מוסד התכנון עשוי לשנות אותה בעקבות התנגדויות.',
    recommendation_he: 'לעקוב אחרי החלטת הוועדה בהתנגדויות. אם התוכנית שונתה בעקבות התנגדות של אחרים באופן שעשוי להשפיע עליכם, לבקש בכתב להישמע לפני ההכרעה.' } : null),

  'deposit-approaching': (c) => (isApproaching(c) ? { status: 'info', evidence_refs: ids('F:status', c.has('F:stage') && 'F:stage', c.dates.deposit_discussion && 'D:deposit_discussion'),
    finding_he: `לפי המקור הוחלט להפקיד את התוכנית והיא במילוי תנאים להפקדה${c.dates.deposit_discussion ? ` (דיון בהפקדה: ${heDate(c.dates.deposit_discussion)})` : ''}. היא עדיין לא הופקדה, ולכן עוד לא רץ מועד להתנגדות.`,
    recommendation_he: 'זה הזמן להכין טיעונים ולהוריד את מסמכי התוכנית. ההודעה על ההפקדה מתפרסמת בתוך 15 ימים ממילוי התנאים, ומאז נספרים חודשיים להתנגדות. כדאי לעקוב כל יום.' } : null),

  'early-notice-77-78': (c) => (isEarly(c) ? { status: 'info', evidence_refs: ids('F:status'),
    finding_he: 'בסטטוס מופיעה הודעה לפי סעיפים 77–78: התוכנית בהכנה וטרם הופקדה.',
    recommendation_he: 'לבדוק בהודעה ברשומות אילו תנאים נקבעו להיתרים בתחום ועד מתי (עד שלוש שנים, אלא אם הוארכו מנימוקים מיוחדים). מי שנפגע מהתנאים רשאי לערור. זה הזמן לפנות לוועדה מוקדם, לפני ההפקדה.' } : null),

  'mature-trees': (c) => {
    const trees = c.cite(new RegExp(`עצים|${word('עץ')}|כריתה|נטיעות|${word('יער')}`));
    const detailed = /מפורטת/.test(c.kind);
    if (!trees.length && !(detailed && (c.area ?? 0) >= 35)) return null;
    if (trees.length) return { status: 'verify', evidence_refs: trees,
      finding_he: 'בנתוני התוכנית יש סימון או ייעוד שקשור לעצים.',
      recommendation_he: 'לבדוק בתשריט שהעצים הבוגרים מסומנים, ואילו מהם לכריתה או להעתקה. לבדוק בפרוטוקול שמוסד התכנון דן בשמירה עליהם, ואם התוכנית מחייבת התייעצות עם פקיד היערות שזו התקיימה. אפשר לבקש לשמר עצים ערכיים בתוכנית.' };
    return { status: 'verify', evidence_refs: ids('F:authority', 'F:area'),
      finding_he: `תוכנית מפורטת בשטח ${c.area} דונם, ובנתוני המאגר אין סימון עצים.`,
      recommendation_he: 'לבדוק בתשריט ובנספח העצים שהעצים הבוגרים סומנו. בתוכנית מפורטת גדולה ייתכן שנדרשת התייעצות עם פקיד היערות (לפי התקנות של 2015). היעדר סימון בתשריט, כשיש עצים בשטח, הוא טענה אפשרית.' };
  },

  'local-authority-62a': (c) => {
    const cites62a = c.cite(/62\s?א/, ['F:objectives']);
    if (!cites62a.length && !(/מקומית/.test(`${c.kind} ${c.committee}`) && /סמכות/.test(`${c.kind} ${c.committee}`))) return null;
    const units = c.qty.quantity_delta_120 ?? 0;
    return { status: 'verify', evidence_refs: ids(cites62a, c.has('F:authority') && 'F:authority', c.has('F:committee') && 'F:committee', units > 0 && 'Q:quantity_delta_120'),
      finding_he: `${cites62a.length ? 'מטרות התוכנית מפנות לסעיף 62א, כלומר היא מוגשת בסמכות ועדה מקומית' : 'לפי המאגר התוכנית בסמכות ועדה מקומית'}${units > 0 ? `, ומוסיפה ${units} יחידות דיור` : ''}.`,
      recommendation_he: 'לעבור על מטרות התוכנית ועל כל הוראה בתקנון ולוודא שכל נושא נמנה ברשימה של סעיף 62א. נושא שאינו ברשימה עשוי להיות חריגה מסמכות הוועדה המקומית, וזו טענה שאפשר להעלות בהתנגדות.' };
  },

  'agricultural-land': (c) => {
    const hits = c.cite(new RegExp(`חקלאי|שטח פתוח|שטחים פתוחים|נוף כפרי|נוף פתוח|${word('יער')}`), ['L:', 'F:objectives']);
    return hits.length ? { status: 'verify', evidence_refs: hits,
      finding_he: 'בתוכנית יש ייעוד קרקע חקלאי או שטח פתוח, או שינוי שלהם.',
      recommendation_he: 'לבדוק אם הקרקע מוגדרת חקלאית ומיועדת לחקלאות או לשטח פתוח בתוכנית המתאר המחוזית. אם כן, לבדוק שהתקבל אישור הוועדה לשמירה על קרקע חקלאית ושטחים פתוחים לפני האישור. היעדר אישור נדרש הוא טענה אפשרית.' } : null;
  },

  'coastal-environment': (c) => {
    const hits = c.cite(/חוף|ים התיכון|מעגנה|מרינה|כנרת|ים סוף|מצוק חופי/);
    return hits.length ? { status: 'verify', evidence_refs: hits,
      finding_he: 'בנתוני התוכנית יש סימון או ייעוד שקשור לחוף או לים.',
      recommendation_he: 'לבדוק אם התוכנית כולה או חלקה בתוך 300 מ\' מקו החוף. אם כן, לבדוק שהוועדה לשמירת הסביבה החופית אישרה אותה לפני ההפקדה (או שהיא פטורה), ושנשמר מעבר חופשי לאורך החוף.' } : null;
  },

  'antiquities': (c) => {
    const hits = c.cite(/עתיקות|ארכאולוג|אתר היסטורי/);
    return hits.length ? { status: 'verify', evidence_refs: hits,
      finding_he: 'בנתוני התוכנית יש סימון של עתיקות או אתר ארכאולוגי.',
      recommendation_he: 'לבדוק בתקנון שיש הוראה על תיאום עם רשות העתיקות ואישורה לפני עבודות, וגם לגבי בנייה בנכס הגובל באתר. לבדוק אם רשות העתיקות הגישה עמדה לתוכנית.' } : null;
  },

  'eia': (c) => {
    const must = c.cite(/תחנת כוח|תחנת כח|שדה תעופה|נמל|מעגנה|מרינה|בית זיקוק|פסולת מסוכנת|ייבוש/);
    const may = c.cite(new RegExp(`תעשי|מתח עליון|מתח על|מרכז תחבורה|מסוף|כרייה|חציבה|מחצבה|${word('נחל')}|חוף`));
    if (!must.length && !may.length) return null;
    if (must.length) return { status: 'verify', evidence_refs: must,
      finding_he: 'בנתוני התוכנית מופיע נושא שתקנה 2(1) מחייבת בו תסקיר השפעה על הסביבה.',
      recommendation_he: 'לבדוק שהוגש תסקיר ושהוא חלק ממסמכי ההפקדה, כך שאפשר להגיב עליו בתקופת ההתנגדויות. דחיית בדיקות סביבתיות לשלב ההיתר היא טענה שהתקבלה בעבר.' };
    return { status: 'verify', evidence_refs: may,
      finding_he: 'בנתוני התוכנית יש נושא שבו מוסד התכנון רשאי לדרוש תסקיר (תקנה 2(2)), למשל תעשייה, קו מתח עליון, תחבורה או אזור רגיש.',
      recommendation_he: 'לבדוק אם נדרש תסקיר או נספח סביבתי ומה עמדת היועץ הסביבתי. אם לא נבחנה ההשפעה, אפשר לבקש בהתנגדות שתיבדק לפני האישור.' };
  },

  'expropriation': (c) => {
    const hits = c.cite(/שטח ציבורי פתוח|שצ"?פ|מבנים ומוסדות ציבור|מבני ציבור|דרך|הפקעה|לצורכי ציבור|לצרכי ציבור/, ['L:', 'F:objectives']);
    return hits.length ? { status: 'info', evidence_refs: hits,
      finding_he: 'התוכנית מייעדת שטחים לצורכי ציבור (כמו דרך, שטח ציבורי פתוח או מבני ציבור), שעשויים להיות מופקעים.',
      recommendation_he: 'לבעלי מגרש שחלקו מיועד לצורכי ציבור: לבדוק איזה חלק מהמגרש מיועד, אם ההפקעה עוברת ארבע עשיריות, ואם יתרת המגרש מאבדת משוויה. אלה טענות שאפשר להעלות כבר בשלב ההתנגדות.' } : null;
  },

  'merge-without-consent-127': (c) => {
    const m = matchSection127(planText(c));
    if (!m) return null;
    const found: Record<Section127Level, string> = {
      merge: 'לפי נתוני התוכנית יש בה איחוד מגרשים ללא הסכמה, ולא מוזכרת חלוקה מחדש. זה המצב שסעיף 127 עוסק בו.',
      joint: 'לפי נתוני התוכנית יש בה איחוד וחלוקה ללא הסכמה. בדרך כלל חל אז סעיף 122. סעיף 127 עשוי לחול אם מגרש חדש, כולו או חלקו, נשאר משותף לכמה בעלים.',
      unstated: 'לפי נתוני התוכנית יש בה איחוד מגרשים, ולא כתוב אם כל הבעלים הסכימו. אם לא כולם הסכימו, סעיף 127 עשוי לחול.',
    };
    const check: Record<Section127Level, string> = {
      merge: 'לבדוק בתקנון שהאיחוד אכן ללא הסכמת כל הבעלים ושאין חלוקה מחדש.',
      joint: 'לבדוק בטבלת ההקצאה והאיזון אם יש מגרשים חדשים שהוקצו במשותף לכמה בעלים.',
      unstated: 'לבדוק בתקנון, בפרק על איחוד וחלוקה, אם האיחוד הוא בהסכמת כל הבעלים.',
    };
    return { status: 'verify', evidence_refs: [`F:${m.field}`],
      finding_he: `${found[m.level]} בלשון התוכנית: "${m.quote}"`,
      recommendation_he: `${check[m.level]} ${isApproved(c)
        ? 'לפי המאגר התוכנית אושרה: בעל מגרש שלא הסכים צריך לברר מיד אם הוועדה המקומית שלחה הודעה עם מועד להגשת התביעה, ומהו המועד.'
        : 'התוכנית עוד לא אושרה לפי המאגר: אפשר להעלות את הנושא בהתנגדות, ולעקוב אחרי האישור ואחרי הודעה של הוועדה המקומית על מועד להגשת התביעה.'} מומלץ להתייעץ עם עורך דין ועם שמאי מקרקעין.` };
  },

  'rezoned-public-land-195-196': (c) => {
    const m = matchSection196(planText(c));
    return m ? { status: 'verify', evidence_refs: [`F:${m.field}`],
      finding_he: `לפי נתוני התוכנית, שטח שיועד לצורכי ציבור (כמו דרך או שטח ציבורי פתוח) מקבל ייעוד אחר או מתבטל. בלשון התוכנית: "${m.quote}"`,
      recommendation_he: 'הסעיפים חלים רק אם השטח הופקע בעבר או נרכש לצורך ביצוע תוכנית, והמאגר לא מציין זאת. לבדוק בנסח הטאבו ובהודעות ההפקעה ברשומות אם השטח הופקע, ממי, ואם שולמו פיצויים. מי שהקרקע הופקעה ממנו: לפנות לוועדה המקומית ולהתייעץ עם עורך דין.' } : null;
  },

  'appeal-110-112': (c) => {
    const deciding = /הכרעה בהתנגדויות|בהליך אישור/.test(c.status);
    const decided = [c.dates.approval_discussion, c.dates.gazette_publication].filter((d): d is string => !!d).sort().pop();
    // The appeal windows are short: an approval from more than three months ago is no longer a reason to mention them.
    const recent = isApproved(c) && !!decided && decided >= addDays(c.today, -90) && decided <= c.today;
    if (!deciding && !recent) return null;
    const refs = ids('F:status', c.has('F:stage') && 'F:stage', recent && (decided === c.dates.approval_discussion ? 'D:approval_discussion' : 'D:gazette_publication'));
    if (isNationalHousing(c)) return { status: 'verify', evidence_refs: refs,
      finding_he: 'נראה שזו תוכנית של ועדה ארצית לדיור או לתשתיות. שם דרכי הערעור נקבעות בחוק אחר, וסעיפים 110 ו־112 עשויים לא לחול.',
      recommendation_he: 'לבדוק בהחלטה עצמה אם אפשר לערער עליה, לאן ועד מתי. המועד: דרוש אימות.' };
    return { status: 'verify', evidence_refs: refs,
      finding_he: recent ? `לפי המאגר התוכנית אושרה לאחרונה (התאריך האחרון במאגר: ${heDate(decided!)}).` : 'לפי המאגר התוכנית בשלב ההכרעה או האישור.',
      recommendation_he: 'מי שהגיש התנגדות: לבדוק מתי נמסרה לכם ההחלטה בכתב, כי ממנה נספרים הימים ולא מהתאריך שבמאגר. לבדוק אם החליטה ועדה מחוזית או ועדה מקומית, כי המסלול והמועד שונים. המועדים קצרים, ולכן כדאי לפנות לעורך דין מיד עם קבלת ההחלטה. המועד: דרוש אימות.' };
  },

  'reparcelling': (c) => {
    const m = matchSection122(planText(c));
    const hits = c.cite(/איחוד וחלוקה|חלוקה מחדש|טבלת הקצאה|טבלאות הקצאה|איזון/);
    if (m) return { status: 'verify', evidence_refs: ids(`F:${m.field}`, hits),
      finding_he: `${m.level === 'no_consent' ? 'לפי נתוני התוכנית יש בה חלוקה של מגרשים ללא הסכמת כל הבעלים.' : 'בתוכנית יש איחוד וחלוקה, ולא כתוב אם כל הבעלים הסכימו. הסעיף חל רק אם לא כולם הסכימו.'} בלשון התוכנית: "${m.quote}"`,
      recommendation_he: `${m.level === 'no_consent' ? '' : 'לבדוק בתקנון אם האיחוד והחלוקה בהסכמת כל הבעלים. אם לא: '}לבדוק בטבלת ההקצאה והאיזון שהמגרש החדש קרוב למגרש הקודם, ששוויו היחסי נשמר ושנקבעו תשלומי איזון. מוסד התכנון רשאי להעביר את ההחלטה על זכויות הבעלים לבורר.` };
    return hits.length ? { status: 'verify', evidence_refs: hits,
      finding_he: 'בתוכנית יש איחוד וחלוקה.',
      recommendation_he: 'לבדוק אם האיחוד והחלוקה בהסכמת כל הבעלים. אם לא, לבדוק בטבלת ההקצאה והאיזון שהמגרש החדש קרוב למגרש הקודם, ששוויו היחסי נשמר ושנקבעו תשלומי איזון.' } : null;
  },

  'relief-limits': (c) => {
    // Names and objectives are read by the shared rule (skips "הרכבת הקלה" and "לא יותרו הקלות"); marks by the word itself.
    const m = matchSection149(planText(c));
    const relief = ids(m && `F:${m.field}`, c.ev.filter((e) => /^(L:|E:)/.test(e.id) && /הקלה|הקלות|שימוש חורג/.test(withoutLightRail(`${e.label} ${flat(e.value)}`))).map((e) => e.id));
    if (!relief.length) return null;
    const adds = relief.filter((id) => c.cite(/תוספת קומ|קומה נוספת|קומות נוספות|תוספת יח|יחידות דיור נוספות|תוספת שטח|תוספת זכויות/).includes(id));
    return { status: 'verify', evidence_refs: ids(adds, relief),
      finding_he: adds.length ? 'בנתוני התוכנית מופיעה הקלה, ובאותו נתון גם תוספת קומות, יחידות דיור או שטחי בנייה.' : 'בנתוני התוכנית מופיעה הקלה או שימוש חורג.',
      recommendation_he: [
        adds.length ? 'לבדוק אם התוספת נקבעת כהוראה בתוכנית עצמה או מתבקשת כהקלה. לפי סעיף 151(ב)(1) נושאי הקלה לא יכללו הוספת שטחי בנייה, יחידות דיור או קומות, למעט חריגים שבחוק ובתקנות. אם התוספת מתבקשת כהקלה ואין חריג, זו טענה אפשרית.' : '',
        'בבקשה להקלה: לבדוק שפורסמה בעיתון, שהוצב שלט בחזית ושנמסרה הודעה לבעלים ולמחזיקים בנכסים הגובלים. ההתנגדות מוגשת תוך 15 ימים מהפרסום או מקבלת ההודעה.',
      ].filter(Boolean).join(' ') };
  },

  'compensation-197': (c) => {
    if (!isApproved(c) && !isDeposited(c)) return null;
    const gazette = approvalGazette({ status: c.status, stage: c.stage, gazette: c.dates.gazette_publication, approval_discussion: c.dates.approval_discussion });
    if (gazette) {
      const until = addYears(gazette, CLAIM_YEARS), passed = until < c.today;
      return { status: passed ? 'info' : 'verify', evidence_refs: ids('F:status', 'D:gazette_publication'),
        finding_he: `לפי המאגר התוכנית אושרה, והפרסום ברשומות היה ב־${heDate(gazette)}. שלוש שנים מאז הן ${heDate(until)}${passed ? ', ולכן נראה שהמועד לתביעה עבר' : ''}. המועד: דרוש אימות.`,
        recommendation_he: passed
          ? 'לבדוק את תאריך פרסום האישור ברשומות. אם המועד אכן עבר, אפשר לבקש משר הפנים הארכה, והיא ניתנת רק מטעמים מיוחדים.'
          : 'מי שמקרקעיו בתחום התוכנית או גובלים בה ושוויים ירד בגללה: לבדוק ברשומות את תאריך פרסום האישור, ולפנות מוקדם לשמאי מקרקעין ולעורך דין. התביעה מוגשת לוועדה המקומית. המאגר לא מראה אם הייתה ירידת ערך.' };
    }
    return { status: 'info', evidence_refs: ids(c.has('F:stage') ? 'F:stage' : 'F:status'),
      finding_he: isApproved(c) ? 'לפי המאגר התוכנית אושרה.' : 'התוכנית בהפקדה. אם תאושר ותפגע בשווי מקרקעין בתחומה או הגובלים בה, תיפתח זכות לתבוע פיצויים.',
      recommendation_he: 'מי שמקרקעיו בתחום התוכנית או גובלים בה ושוויים עשוי לרדת: תביעה לפי סעיף 197 מוגשת לוועדה המקומית תוך שלוש שנים מתחילת תוקף התוכנית. את תאריך תחילת התוקף יש לבדוק בפרסום האישור ברשומות. מומלץ להתייעץ עם שמאי מקרקעין.' };
  },

  'public-allocation': (c) => {
    // Small infill (under 20 units) is usually served by existing public services: not reported. A possible gap needs
    // at least 100 added units with no public land use at all in the layers we read.
    const units = c.qty.quantity_delta_120 ?? 0;
    if (units < 20) return null;
    const pub = c.cite(new RegExp(`ציבור|שצ"?פ|${word('גן')}|פארק|חינוך|קהילתי`), ['L:']);
    const builtPublic = (c.qty.quantity_delta_80 ?? 0) > 0 || (c.qty.pq_detailed_plan_80 ?? 0) > 0;
    const layers = c.ev.filter((e) => e.id.startsWith('L:')).map((e) => e.id);
    if (!pub.length && !builtPublic && !layers.length) return { status: 'verify', evidence_refs: ids('Q:quantity_delta_120', c.has('G:no_layers') && 'G:no_layers'),
      finding_he: `התוכנית מוסיפה ${units} יחידות דיור. ייעודי הקרקע שלה עוד לא נקראו מהמאגר, ולכן לא ידוע אם יש בה שטחים לצורכי ציבור.`,
      recommendation_he: 'לבדוק בתשריט ובנספח הפרוגרמה לצורכי ציבור אם הצורך של התושבים החדשים בגנים, בכיתות ובמבני ציבור נבחן ואיפה הוא מסופק.' };
    // A mixed-use designation, or one deferred to another approved plan, may already hold public uses: verify only.
    const mixed = c.cite(/מעורב|עפ"?י תכנית מאושרת אחרת|לפי תכנית מאושרת אחרת/, ['L:']);
    if (!pub.length && !builtPublic && mixed.length) return { status: 'verify', evidence_refs: ids('Q:quantity_delta_120', mixed),
      finding_he: `התוכנית מוסיפה ${units} יחידות דיור. בייעודי הקרקע שלה אין שטח ציבורי מפורש, אבל יש ייעוד מעורב או ייעוד לפי תוכנית אחרת שעשוי לכלול שימושים ציבוריים.`,
      recommendation_he: 'לבדוק בתקנון אם הייעוד המעורב מחייב שטחים לצורכי ציבור ובאיזה היקף, ובנספח הפרוגרמה אם הצורך של התושבים החדשים מסופק.' };
    if (!pub.length && !builtPublic) return { status: units >= 100 ? 'possible_gap' : 'verify', evidence_refs: ids('Q:quantity_delta_120', layers.slice(0, 3)),
      finding_he: `התוכנית מוסיפה ${units} יחידות דיור, ובייעודי הקרקע שלה במאגר לא נמצא שטח ציבורי פתוח או מבני ציבור, ואין תוספת שטח למבני ציבור.`,
      recommendation_he: 'לבדוק בתקנון ובנספח הפרוגרמה לצורכי ציבור אם הצורך של התושבים החדשים בגנים, בכיתות ובמבני ציבור נבחן ואיפה הוא מסופק. אם לא נבחן, זו טענה אפשרית בהתנגדות.' };
    return { status: 'verify', evidence_refs: ids('Q:quantity_delta_120', pub, builtPublic && (c.has('Q:quantity_delta_80') ? 'Q:quantity_delta_80' : 'Q:pq_detailed_plan_80')),
      finding_he: `התוכנית מוסיפה ${units} יחידות דיור, ויש בה גם ייעוד או שטח לצורכי ציבור.`,
      recommendation_he: 'לבדוק בנספח הפרוגרמה שהשטחים לצורכי ציבור מספיקים לתוספת הדיור לפי המדריך, ולא רק קיימים.' };
  },
};

// ---------------------------------------------------------------- public API

const ORDER: Record<LegalStatus, number> = { possible_gap: 0, verify: 1, info: 2 };

/** Run every check over one plan's evidence. Results that cite no plan evidence are dropped. */
export function checkPlanAgainstLaw(evidence: Evidence[], today = israelDate()): LegalResult[] {
  const c = context(evidence, today);
  const known = new Set(evidence.map((e) => e.id));
  const out: LegalResult[] = [];
  for (const p of PROVISIONS) {
    const r = CHECKS[p.slug]?.(c);
    if (!r) continue;
    const refs = r.evidence_refs.filter((id) => known.has(id));
    if (!refs.length) continue;
    const src = LAW_SOURCES[p.source];
    out.push({
      slug: p.slug, law: src.name, section: p.section, title: p.title, requirement_he: p.requirement_he,
      status: r.status, status_he: LEGAL_STATUS_HE[r.status], finding_he: r.finding_he.replaceAll('נזק', 'השפעה אפשרית'),
      recommendation_he: r.recommendation_he.replaceAll('נזק', 'השפעה אפשרית'), evidence_refs: refs,
      source_url: p.anchor ? `${src.url}#${encodeURIComponent(p.anchor)}` : src.url, verification_he: src.verification,
    });
  }
  return out.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
}

/** Evidence items for the analysis prompt: LAW:<slug>, one per provision that this plan's data triggered. */
export function legalEvidence(results: LegalResult[]): Evidence[] {
  return results.map((r) => ({
    id: `LAW:${r.slug}`,
    label: `הוראת חוק: ${r.law}, ${r.section} – ${r.title}`,
    value: { 'מה נקבע': r.requirement_he, 'ממצא אוטומטי': `${r.status_he}: ${r.finding_he}`, 'נשען על': r.evidence_refs.join(', ') },
    source: r.source_url,
  }));
}

export const provision = (slug: string) => BY_SLUG.get(slug);

/** Added to the analysis system prompt when LAW: evidence is given. */
export const LEGAL_GUIDANCE = `Some evidence items are legal provisions (id "LAW:<slug>") that automatic checks found may apply to this plan, with the automatic finding.
- In "legal_findings", go through these provisions: for each, say in Hebrew what in this plan may not meet the provision or must be verified, and give a concrete recommendation (what to check, what to ask for in an objection).
- Every legal finding must cite the LAW id and at least one plan evidence id (F:, D:, Q:, L:, E:, DOC:). Read the attached plan documents when given: they often answer what the data cannot (e.g. whether trees are marked, whether an approval was obtained).
- Never state that the plan breaches the law or that an objection will succeed. Use "פער אפשרי" only when the plan evidence points at a requirement that seems unmet; otherwise "דרוש אימות".
- Objection deadlines always remain "דרוש אימות" until checked against the official deposit notice.
- This is research support for professional review, not legal advice.`;
