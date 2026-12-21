// One timeline per plan (and its case): every dated step we hold, each with its source and whether it is verified.
// Dates from the planning database are "לפי המקור"; an objection deadline stays "דרוש אימות" until verified.
// Steps we expect but do not have are listed as gaps, never invented.

import { israelDate } from '../lib/time.ts';

export type StepKind = 'source_date' | 'event' | 'local_notice' | 'case' | 'objection' | 'expected';
export interface TimelineStep {
  date: string | null;        // YYYY-MM-DD (Israel date) or ISO time; null for an expected step with no date
  kind: StepKind;
  label: string;
  detail?: string | null;
  source: string;             // plain Hebrew name of where it came from
  source_url?: string | null;
  verification: 'source' | 'needs_verification' | 'verified' | 'member' | 'gap';
  future?: boolean;
}

const XPLAN = 'מאגר התוכניות של מנהל התכנון';
const DATE_STEPS: [key: string, label: string][] = [
  ['received', 'התוכנית התקבלה במוסד התכנון'],
  ['threshold', 'עמידה בתנאי סף'],
  ['deposit_discussion', 'דיון בהפקדה'],
  ['newspaper_publication', 'פרסום ההפקדה בעיתונים'],
  ['gazette_publication', 'פרסום ההפקדה ברשומות'],
  ['objection_deadline', 'מועד אחרון להתנגדויות'],
  ['approval_discussion', 'דיון באישור'],
];
const EVENT_SKIP = new Set(['plan_new']);
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

export interface TimelineInput {
  today: string;
  plan: { status: string | null; official_url: string | null };
  dates: Record<string, string | null>;
  deadlines: { deadline: string | null; verification_state: string; source_field: string; checked_at?: unknown }[];
  events: { event_type: string; title: string; source_date: unknown; detected_at: unknown }[];
  notices: { publication_date: unknown; doc_type: string | null; description: string | null; pdf_url: string | null; committee: string | null }[];
  caseHistory?: { changed_at: unknown; to_status_he: string; reason: string | null }[];
  objections?: { filed_on: unknown; created_at: unknown; filed_by: string; filer_label: string | null; source_url: string | null; note: string | null }[];
}

export function buildTimeline(d: TimelineInput): TimelineStep[] {
  const out: TimelineStep[] = [];
  for (const [k, label] of DATE_STEPS) {
    const v = d.dates?.[k];
    if (!v) continue;
    if (k === 'objection_deadline') {
      const dl = d.deadlines.find((x) => x.deadline && String(x.deadline).slice(0, 10) === String(v).slice(0, 10));
      out.push({ date: String(v).slice(0, 10), kind: 'source_date', label, source: XPLAN, source_url: d.plan.official_url,
        verification: dl?.verification_state === 'verified' ? 'verified' : 'needs_verification', detail: dl?.verification_state === 'verified' ? 'אומת מול הפרסום הרשמי' : 'דרוש אימות מול הפרסום הרשמי' });
      continue;
    }
    out.push({ date: String(v).slice(0, 10), kind: 'source_date', label, source: XPLAN, source_url: d.plan.official_url, verification: 'source' });
  }
  for (const e of d.events) {
    if (EVENT_SKIP.has(e.event_type)) continue;
    out.push({ date: day(e.source_date) ?? day(e.detected_at), kind: 'event', label: e.title, source: XPLAN, verification: 'source',
      detail: e.detected_at ? `זוהה בסריקה ב-${israelDate(new Date(String(day(e.detected_at)))).split('-').reverse().join('.')}` : null });
  }
  for (const n of d.notices) {
    out.push({ date: day(n.publication_date), kind: 'local_notice', label: `פרסום ועדה מקומית: ${n.doc_type ?? 'פרסום'}`, detail: n.description,
      source: n.committee ? `אתר הוועדה המקומית (${n.committee})` : 'אתר הוועדה המקומית', source_url: n.pdf_url, verification: 'source' });
  }
  for (const h of d.caseHistory ?? []) {
    out.push({ date: day(h.changed_at), kind: 'case', label: `התיק: ${h.to_status_he}`, detail: h.reason, source: 'תיק הפעולה', verification: 'member' });
  }
  for (const o of d.objections ?? []) {
    out.push({ date: day(o.filed_on) ?? day(o.created_at), kind: 'objection', label: o.filed_by === 'us' ? 'הגשנו התנגדות' : `הוגשה התנגדות${o.filer_label ? `: ${o.filer_label}` : ' של גורם אחר'}`,
      detail: o.note, source: o.source_url ? 'נרשם בתיק, עם קישור למקור' : 'נרשם בתיק על ידי חבר צוות', source_url: o.source_url, verification: 'member' });
  }
  // Expected next step, as a gap: a deposited plan without a known deadline, or a plan on its way to deposit.
  const status = d.plan.status ?? '';
  if (/במילוי תנאים להפקדה/.test(status)) {
    out.push({ date: null, kind: 'expected', label: 'צפוי: פרסום הודעה על ההפקדה (תוך 15 ימים ממילוי התנאים)', source: 'חוק התכנון והבנייה, סעיף 89', verification: 'gap', future: true });
  } else if (/הפקדה/.test(status) && !d.dates?.objection_deadline) {
    out.push({ date: null, kind: 'expected', label: 'מועד אחרון להתנגדויות: לא פורסם במקור', source: XPLAN, verification: 'gap', future: true });
  }
  const sortKey = (s: TimelineStep) => (s.date ? String(s.date).slice(0, 10) : '9999-99-99');
  return out
    .map((s) => ({ ...s, future: s.future ?? (s.date ? String(s.date).slice(0, 10) > d.today : false) }))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || (a.kind === 'source_date' ? -1 : 1));
}
