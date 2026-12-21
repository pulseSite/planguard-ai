// Case report ("Intelligence Report") — self-contained Hebrew RTL HTML, printable to PDF.
// Content beyond source evidence is never generated here; every value cites its source.

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const fmtDate = (d: unknown) => {
  if (!d) return '—';
  const x = d instanceof Date ? d : new Date(String(d).length === 10 ? `${d}T12:00:00Z` : String(d));
  return new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'medium' }).format(x);
};

import { caseStatusLabel } from '../lib/caseStatus.ts';

type Row = Record<string, any>;
const fmtDateTime = (d: unknown) => (d ? new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'medium', timeStyle: 'short' }).format(d instanceof Date ? d : new Date(String(d))) : '—');

export function renderCaseReport(d: { kase: Row; plan: Row; facts: Row[]; deadlines: Row[]; events: Row[]; tasks: Row[]; notes: Row[]; statusHistory?: Row[] }): string {
  const p = d.plan;
  const now = new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'long', timeStyle: 'short' }).format(new Date());
  const deadlineRows = d.deadlines.length
    ? d.deadlines.map((x) => `<tr><td>${fmtDate(x.deadline)}</td><td>${fmtDate(x.publication_date)}</td><td><bdi>${esc(x.source_field)}</bdi></td><td>${x.verification_state === 'verified' ? 'אומת' : 'דרוש אימות מול הפרסום הרשמי'}</td></tr>`).join('')
    : '<tr><td colspan="4">לא נמצא מועד התנגדות במקור. אין להסיק מכך שאין מועד.</td></tr>';
  const factRows = d.facts.length
    ? d.facts.map((f) => `<tr><td>${esc(f.field)}</td><td>${esc({ approved: 'מאושר', proposed: 'מוצע', delta: 'שינוי', unknown: 'לא ידוע' }[f.state as string])}</td><td><bdi>${esc(f.value)}</bdi> ${esc(f.unit)}</td><td><bdi>${esc(f.source_field ?? `מסמך ${f.source_document_id}`)}</bdi>${f.page_or_section ? `, ${esc(f.page_or_section)}` : ''}</td></tr>`).join('')
    : '<tr><td colspan="4">אין נתוני כמויות במקור.</td></tr>';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><title>תיק ${esc(p.plan_number)} — PlanGuard AI</title>
<style>
body{font-family:Heebo,Assistant,Arial,sans-serif;color:#101827;max-width:900px;margin:32px auto;padding:0 24px;line-height:1.6;font-size:15px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 8px;border-bottom:2px solid #34C9C3;padding-bottom:4px}
table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #d5dbe6;padding:6px 8px;text-align:right;vertical-align:top}
th{background:#F3F6FB}.meta{color:#4a5568;font-size:13px}.warn{background:#fff7e6;border-inline-start:4px solid #F2B544;padding:8px 12px}
bdi{unicode-bidi:isolate;font-variant-numeric:tabular-nums}@media print{body{margin:0}}
</style></head><body>
<h1>${esc(d.kase.title)}</h1>
<div class="meta">הופק ב-${esc(now)} (שעון ישראל) · PlanGuard AI · סטטוס תיק: ${esc(caseStatusLabel(d.kase.status))}</div>
<p class="warn">מסמך עבודה לבדיקה מקצועית. אינו חוות דעת משפטית או תכנונית ואינו קובע פגיעה. כל מועד ונתון יש לאמת מול הפרסום הרשמי ומסמכי התוכנית.</p>
<h2>תקציר עובדתי</h2>
<table><tbody>
<tr><th>מספר תוכנית</th><td><bdi dir="ltr">${esc(p.plan_number)}</bdi></td></tr>
<tr><th>שם</th><td>${esc(p.name)}</td></tr>
<tr><th>מחוז / יישוב</th><td>${esc(p.district)} / ${esc(p.municipality)}</td></tr>
<tr><th>ועדה</th><td>${esc(p.committee)}</td></tr>
<tr><th>סטטוס במקור</th><td>${esc(p.status)} — ${esc(p.stage)}</td></tr>
<tr><th>עדכון אחרון במקור</th><td>${fmtDate(p.source_updated_at)}</td></tr>
<tr><th>מטרות (כלשון המקור)</th><td>${esc(p.objectives)}</td></tr>
<tr><th>מקור רשמי</th><td>${p.official_url ? `<a href="${esc(p.official_url)}">${esc(p.official_url)}</a>` : '—'}</td></tr>
</tbody></table>
<h2>מועדי התנגדות</h2>
<table><thead><tr><th>מועד אחרון</th><th>פרסום</th><th>שדה מקור</th><th>אימות</th></tr></thead><tbody>${deadlineRows}</tbody></table>
<h2>כמויות ושינויי זכויות (משדות המקור)</h2>
<table><thead><tr><th>נתון</th><th>מצב</th><th>ערך</th><th>מקור</th></tr></thead><tbody>${factRows}</tbody></table>
<h2>ציר זמן אירועים שזוהו</h2>
<table><thead><tr><th>זוהה</th><th>תאריך במקור</th><th>אירוע</th></tr></thead><tbody>
${d.events.map((e) => `<tr><td>${fmtDate(e.detected_at)}</td><td>${fmtDate(e.source_date)}</td><td>${esc(e.title)}</td></tr>`).join('') || '<tr><td colspan="3">אין אירועים</td></tr>'}
</tbody></table>
<h2>משימות</h2>
<ul>${d.tasks.map((t) => `<li>${t.done ? '☑' : '☐'} ${esc(t.title)}${t.due_date ? ` (עד ${fmtDate(t.due_date)})` : ''}</li>`).join('')}</ul>
<h2>היסטוריית סטטוס</h2>
<table><thead><tr><th>מועד (שעון ישראל)</th><th>מ-</th><th>אל</th><th>סיבה</th></tr></thead><tbody>
${(d.statusHistory ?? []).map((h) => `<tr><td>${fmtDateTime(h.changed_at)}</td><td>${h.from_status ? esc(caseStatusLabel(h.from_status)) : '—'}</td><td>${esc(caseStatusLabel(h.to_status))}</td><td>${esc(h.reason) || '—'}</td></tr>`).join('') || '<tr><td colspan="4">לא נרשמו שינויי סטטוס.</td></tr>'}
</tbody></table>
<h2>הערות ותיעוד</h2>
${d.notes.map((n) => `<p><strong>${fmtDate(n.created_at)} · ${esc(({ note: 'הערה', call: 'שיחה', meeting: 'פגישה', draft_letter: 'טיוטת מכתב' } as Record<string, string>)[n.kind] ?? n.kind)}</strong><br>${esc(n.body).replace(/\n/g, '<br>')}</p>`).join('') || '<p>אין הערות.</p>'}
<h2>מקורות</h2>
<p>${esc(p.attribution)} — ${esc(p.source_name)}. רישיון: ${esc(p.license)}.</p>
</body></html>`;
}
