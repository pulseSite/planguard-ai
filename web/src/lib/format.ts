const TZ = 'Asia/Jerusalem';

const asDate = (v: string | Date) => (v instanceof Date ? v : new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00Z` : v));

export function fmtDate(v?: string | Date | null): string {
  if (!v) return '—';
  return new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(asDate(v));
}
export function fmtDateTime(v?: string | Date | null): string {
  if (!v) return '—';
  return new Intl.DateTimeFormat('he-IL', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(asDate(v));
}
export function fmtRelative(v?: string | null): string {
  if (!v) return 'לא ידוע';
  const mins = Math.round((Date.now() - asDate(v).getTime()) / 60000);
  const rtf = new Intl.RelativeTimeFormat('he', { numeric: 'auto' });
  if (Math.abs(mins) < 60) return rtf.format(-mins, 'minute');
  if (Math.abs(mins) < 60 * 48) return rtf.format(-Math.round(mins / 60), 'hour');
  return rtf.format(-Math.round(mins / 1440), 'day');
}
export function todayIsrael(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function daysUntil(date: string): number {
  return Math.round((asDate(date).getTime() - asDate(todayIsrael()).getTime()) / 86400000);
}
export const fmtNum = (n: unknown) => (n === null || n === undefined || n === '' ? '—' : new Intl.NumberFormat('he-IL').format(Number(n)));

export const EVENT_LABELS: Record<string, string> = {
  plan_new: 'נקלטה לראשונה',
  status_changed: 'שינוי סטטוס',
  deposited: 'הפקדה',
  approved: 'אישור',
  objection_deadline_published: 'מועד התנגדות',
  quantities_changed: 'שינוי כמויות',
  geometry_changed: 'שינוי גבול',
  document_new: 'מסמך חדש',
  deposit_approaching: 'בדרך להפקדה',
  objections_stage: 'שלב ההתנגדויות',
};
export const SIG_LABELS: Record<string, string> = { high: 'דחוף', medium: 'מומלץ לבדיקה', low: 'מידע' };
export const STATE_LABELS: Record<string, string> = { approved: 'מאושר', proposed: 'מוצע', delta: 'שינוי מוצע', unknown: 'לא ידוע' };

/** Status category for colouring the map. Colour is never the only cue: the legend and labels name it. */
export function statusCategory(status?: string | null, stage?: string | null): 'deposit' | 'approved' | 'review' | 'other' {
  if (status === 'הפקדה להתנגדויות/השגות' || stage === 'פרסום הפקדה') return 'deposit';
  if (status === 'אישור' || stage === 'התכנית אושרה' || stage === 'פרסום אישור') return 'approved';
  if (status && /בדיקה|תנאים|הליך|הכרעה/.test(status)) return 'review';
  return 'other';
}
export const CATEGORY_META = {
  deposit: { label: 'בהפקדה (התנגדויות)', color: '#F16D70', dash: [2, 1] },
  review: { label: 'בתהליך / בבדיקה', color: '#F2B544', dash: [1, 0] },
  approved: { label: 'מאושרת', color: '#5385F5', dash: [1, 0] },
  other: { label: 'אחר', color: '#a9b4c8', dash: [1, 0] },
} as const;

/** Plain-Hebrew name for an evidence id whose data is no longer in the list (never show raw ids). */
export function refFallback(r: string): string {
  const [id = '', frag] = r.split('#');
  const page = frag?.match(/^p(\d+)/)?.[1];
  const kind = id.startsWith('DOC:') ? 'מסמך התוכנית' : id.startsWith('Q:') ? 'כמות בטבלת התוכנית' : id.startsWith('D:') ? 'תאריך בתוכנית'
    : id.startsWith('L:') ? 'ייעוד קרקע בתוכנית' : id.startsWith('E:') ? 'סימון בתוכנית' : id.startsWith('PREC:') ? 'תקדים'
    : id.startsWith('LAW:') ? 'הוראת חוק' : 'נתון מהתוכנית';
  return `${kind}${page ? `, עמ' ${page}` : ''} (הנתון השתנה מאז הניתוח)`;
}
