// Per-plan handoff document: self-contained Hebrew RTL HTML laid out for A4, saved as PDF from the browser's
// print dialog. Only stored, sourced values are shown; gaps are shown as gaps. No contact details of anyone.
import { LOGO_SVG } from './logo.ts';
import { LAW_DISCLAIMER_HE, type LegalResult } from '../ai/legal.ts';

type Row = Record<string, any>;

export const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
const toDate = (d: unknown) => (d instanceof Date ? d : new Date(String(d).length === 10 ? `${d}T12:00:00Z` : String(d)));
export const fmtDate = (d: unknown) => (d ? new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'medium' }).format(toDate(d)) : '—');
export const fmtDateTime = (d: unknown) => (d ? new Intl.DateTimeFormat('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'medium', timeStyle: 'short' }).format(toDate(d)) : '—');
const fmtNum = (n: unknown) => (n === null || n === undefined || n === '' ? '—' : new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(Number(n)));
const isoDay = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const DATE_LABELS: Record<string, string> = {
  received: 'קבלת תוכנית', threshold: 'עמידה בתנאי סף', deposit_discussion: 'דיון בהפקדה',
  newspaper_publication: 'פרסום בעיתונים', gazette_publication: 'פרסום ברשומות', objection_deadline: 'אחרון להתנגדויות',
  last_deposit: 'אחרון להפקדה', approval_discussion: 'דיון באישור', last_update: 'עדכון אחרון במקור',
};
export const DOC_TYPES: Record<string, string> = { takanon: 'תקנון (הוראות התוכנית)', tasrit: 'תשריט', nispach: 'נספח', other: 'מסמך' };
export const STRENGTH_ORDER: Record<string, number> = { 'גבוהה': 0, 'בינונית': 1, 'נמוכה': 2 };
const XPLAN = 'מאגר התוכניות של מנהל התכנון';

/** Shared A4 print style for PlanGuard documents (plan handoff, objection package). */
export const REPORT_CSS = `@page{size:A4;margin:16mm 14mm 18mm}
*{box-sizing:border-box}
body{font-family:Heebo,Assistant,"Segoe UI",Arial,sans-serif;color:#101827;background:#eef2f7;margin:0;line-height:1.55;font-size:13.5px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{max-width:820px;margin:24px auto;background:#fff;padding:32px 36px;border-radius:12px;box-shadow:0 2px 16px rgba(16,24,39,.08)}
.toolbar{position:sticky;top:0;z-index:2;display:flex;gap:10px;justify-content:center;align-items:center;padding:10px;background:#0b1220;color:#e6edf7;font-size:14px}
.toolbar button{font:inherit;font-weight:700;background:#34C9C3;color:#0b1220;border:0;border-radius:8px;padding:8px 18px;cursor:pointer;min-height:40px}
header.top{display:flex;align-items:center;gap:14px;border-bottom:3px solid #34C9C3;padding-bottom:14px;margin-bottom:18px}
header.top svg{width:56px;height:56px;flex:none}
.wordmark{font-size:22px;font-weight:800;letter-spacing:.2px}.wordmark span{color:#3B6FE0}
.tagline{color:#4a5568;font-size:12.5px}
.doc-kind{margin-inline-start:auto;text-align:left;color:#4a5568;font-size:12px}
h1{font-size:21px;margin:0 0 4px}h2{font-size:16px;margin:22px 0 8px;color:#0b1220;border-bottom:1.5px solid #d5dbe6;padding-bottom:4px;break-after:avoid}
h3{font-size:14px;margin:14px 0 6px}
.sub{color:#4a5568;margin:0 0 6px}
table{width:100%;border-collapse:collapse;margin:6px 0}th,td{border:1px solid #d5dbe6;padding:5px 8px;text-align:right;vertical-align:top}
thead th,tbody th{background:#F3F6FB;font-weight:600}tbody th{width:32%}
tr{break-inside:avoid}
.box{border-radius:8px;padding:9px 12px;margin:6px 0;border-inline-start:4px solid}
.warn{background:#fff7e6;border-color:#F2B544}.ok{background:#e9f8f1;border-color:#2BB673}.info{background:#eaf1ff;border-color:#3B6FE0}.gap{background:#f3f4f6;border-color:#9aa5b4;color:#374151}
.src{color:#5b6576;font-size:11.5px;margin-top:4px;display:block}
.point{border:1px solid #d5dbe6;border-radius:10px;padding:10px 12px;margin:8px 0;break-inside:avoid}
.point p{margin:6px 0}
.point-head{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.point-head .num{background:#0b1220;color:#fff;border-radius:50%;width:22px;height:22px;display:inline-grid;place-items:center;font-size:12px;flex:none}
.chip{border:1px solid #c9d2e0;border-radius:999px;padding:0 8px;font-size:11.5px;color:#374151}
.chip.s0{background:#fde8e8;border-color:#f3b4b4}.chip.s1{background:#fff3d6;border-color:#f2d38a}.chip.s2{background:#eef2f7}
.objectives{white-space:pre-line}
bdi{unicode-bidi:isolate;font-variant-numeric:tabular-nums}
footer.end{margin-top:26px;border-top:1px solid #d5dbe6;padding-top:10px;color:#5b6576;font-size:11.5px}
@media print{body{background:#fff}.toolbar{display:none}.sheet{box-shadow:none;margin:0;max-width:none;padding:0;border-radius:0}}
@media (max-width:600px){.sheet{margin:0;border-radius:0;padding:18px 16px}header.top svg{width:44px;height:44px}.doc-kind{display:none}}
`;

export interface PlanReportInput {
  plan: Row; dates: Record<string, string | null>; deadlines: Row[]; landuse: Row[]; entities: Row[];
  featuresCheckedAt: unknown; analysis: Row | null; evidence: { id: string; label: string; source: string }[];
  documents: Row[]; notices: Row[]; events: Row[]; today: string; generatedAt?: Date;
  /** Automatic check against planning law (from the plan's data). */
  legal?: LegalResult[];
}

/** Human label for an evidence ref such as "DOC:12#p5" or "L:3". */
export function refLabel(ref: string, ev: Map<string, { label: string; source: string }>, docs: Map<number, Row>): string {
  const [id = '', frag] = ref.split('#');
  const page = frag?.match(/^p(\d+)/)?.[1];
  if (id.startsWith('DOC:')) {
    const d = docs.get(Number(id.slice(4)));
    return `${d ? DOC_TYPES[d.doc_type] ?? 'מסמך' : 'מסמך שהועלה'}${page ? `, עמ' ${page}` : ''}`;
  }
  const e = ev.get(id);
  return e ? `${e.label} (${e.source})` : id;
}

export function renderPlanReport(d: PlanReportInput): string {
  const p = d.plan;
  const generated = fmtDateTime(d.generatedAt ?? new Date());
  const ev = new Map(d.evidence.map((e) => [e.id, e]));
  const docs = new Map(d.documents.map((x) => [Number(x.id), x]));
  const isEarly = String(p.status ?? '').includes('77/78');

  // Objection deadline: source value (unverified) or, when the source has none, an estimate from the last publication.
  const dl = d.deadlines[0];
  let deadlineHtml: string;
  if (dl?.deadline) {
    const state = dl.verification_state === 'verified' ? '<strong>אומת</strong> מול הפרסום הרשמי' : '<strong>דרוש אימות</strong> מול הפרסום הרשמי (רשומות, עיתונות, אתר הוועדה) ובדיקת הארכות';
    deadlineHtml = `<div class="box ${dl.verification_state === 'verified' ? 'ok' : 'warn'}">אחרון להגשת התנגדויות לפי המקור: <strong><bdi>${fmtDate(dl.deadline)}</bdi></strong>${isoDay(dl.deadline) < d.today ? ' (חלף לפי המקור)' : ''}. ${state}.
      <div class="src">מקור: שדה "מועד אחרון להתנגדויות", ${XPLAN} · נבדק ${fmtDateTime(dl.checked_at)}</div></div>`;
  } else if (isEarly) {
    deadlineHtml = `<div class="box info">התראה מוקדמת: התוכנית בהכנה (סעיף 77/78) וטרם הופקדה, ולכן עדיין אין מועד להתנגדות. בשלב זה אפשר לעקוב ולהכין טיעונים.
      <div class="src">מקור: סטטוס התוכנית ב${XPLAN}</div></div>`;
  } else if (p.last_publication_date && String(p.status ?? '').includes('הפקדה')) {
    const est = addDays(isoDay(p.last_publication_date), 60);
    deadlineHtml = `<div class="box warn">המקור לא מציין מועד אחרון להתנגדויות. <strong>הערכה בלבד:</strong> 60 יום מהפרסום האחרון (<bdi>${fmtDate(p.last_publication_date)}</bdi>) הם <strong><bdi>${fmtDate(est)}</bdi></strong>. <strong>דרוש אימות</strong> מול הפרסום הרשמי; ייתכנו מועד אחר או הארכה.
      <div class="src">מקור התאריך: תאריכי הפרסום ב${XPLAN}</div></div>`;
  } else {
    deadlineHtml = `<div class="box gap">לא פורסם מועד התנגדות במקור. אין להסיק מכך שאין מועד או שהוא חלף.</div>`;
  }

  const dateRows = Object.entries(d.dates ?? {}).filter(([, v]) => v)
    .map(([k, v]) => `<tr><th>${esc(DATE_LABELS[k] ?? k)}</th><td><bdi>${fmtDate(v)}</bdi></td></tr>`).join('');

  // AI draft points
  let aiHtml: string;
  const a = d.analysis;
  if (a?.status === 'succeeded' && a.result) {
    const points = [...(a.result.points ?? [])].sort((x: Row, y: Row) => (STRENGTH_ORDER[x.strength] ?? 9) - (STRENGTH_ORDER[y.strength] ?? 9));
    aiHtml = `<p class="box warn">טיוטה שהופקה בעזרת בינה מלאכותית מתוך הנתונים והמסמכים שבמערכת. אינה ייעוץ משפטי או תכנוני ואינה קובעת פגיעה. יש לבדוק כל נקודה מול מסמכי התוכנית ועם איש מקצוע לפני הגשה.
      <span class="src">הופק ${fmtDateTime(a.created_at)}</span></p>
      ${a.result.summary ? `<p>${esc(a.result.summary)}</p>` : ''}
      ${points.length ? points.map((pt: Row, i: number) => `
      <div class="point">
        <div class="point-head"><span class="num">${i + 1}</span><strong>${esc(pt.title)}</strong><span class="chip">${esc(pt.category)}</span><span class="chip s${STRENGTH_ORDER[pt.strength] ?? 9}">חוזק: ${esc(pt.strength)}</span></div>
        <p>${esc(pt.concern)}</p>
        ${pt.who_may_be_affected ? `<p><strong>השפעה אפשרית על:</strong> ${esc(pt.who_may_be_affected)}</p>` : ''}
        ${pt.what_to_verify ? `<p><strong>מה לבדוק:</strong> ${esc(pt.what_to_verify)}</p>` : ''}
        <div class="src">ראיות: ${(pt.evidence_refs ?? []).map((r: string) => esc(refLabel(r, ev, docs))).join(' · ')}</div>
      </div>`).join('') : '<p class="box gap">הניתוח לא מצא נקודות שנתמכות בראיות שבמערכת.</p>'}
      ${(a.result.gaps ?? []).length ? `<h3>מה חסר כדי להשלים את התמונה</h3><ul>${a.result.gaps.map((g: string) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}`;
  } else {
    aiHtml = '<p class="box gap">עדיין אין ניתוח לתוכנית זו. אפשר להפעיל אותו מכרטיס התוכנית במערכת.</p>';
  }

  // Check against planning law: automatic results from the plan's data, then the AI's reading of them (if any).
  const legal = d.legal ?? [];
  const aiLegal: Row[] = a?.status === 'succeeded' ? (a.result?.legal_findings ?? []) : [];
  const legalCls: Record<string, string> = { possible_gap: 'warn', verify: 'info', info: 'gap' };
  const legalHtml = `<p class="box warn">${esc(LAW_DISCLAIMER_HE)}</p>
    ${legal.length ? legal.map((r) => `
      <div class="point">
        <div class="point-head"><strong>${esc(r.title)}</strong><span class="chip">${esc(r.section)}</span><span class="chip ${r.status === 'possible_gap' ? 's0' : r.status === 'verify' ? 's1' : 's2'}">${esc(r.status_he)}</span></div>
        <p class="box ${legalCls[r.status]}"><strong>מה נמצא בתוכנית:</strong> ${esc(r.finding_he)}</p>
        <p><strong>המלצה:</strong> ${esc(r.recommendation_he)}</p>
        <p><strong>מה החוק קובע:</strong> ${esc(r.requirement_he)}</p>
        <div class="src">מקור: ${esc(r.law)}, ${esc(r.section)} · ${esc(r.verification_he)} · ראיות: ${r.evidence_refs.map((x) => esc(refLabel(x, ev, docs))).join(' · ')}</div>
      </div>`).join('') : '<p class="box gap">בנתוני התוכנית לא נמצאו סימנים להוראות החוק שנבדקות אוטומטית. אין להסיק מכך שהתוכנית תקינה.</p>'}
    ${aiLegal.length ? `<h3>קריאת הטיוטה (AI) מול החוק</h3>${aiLegal.map((f) => `
      <div class="point">
        <div class="point-head"><strong>${esc(f.title)}</strong><span class="chip ${f.status === 'פער אפשרי' ? 's0' : 's1'}">${esc(f.status)}</span></div>
        <p>${esc(f.finding)}</p>
        <p><strong>המלצה:</strong> ${esc(f.recommendation)}</p>
        <div class="src">ראיות: ${[...(f.law_refs ?? []), ...(f.evidence_refs ?? [])].map((x: string) => esc(refLabel(x, ev, docs))).join(' · ')}</div>
      </div>`).join('')}` : ''}`;

  const landuseHtml = d.landuse.length
    ? `<table><thead><tr><th>ייעוד קרקע</th><th>תאים</th><th>דונם לפי התוכנית</th><th>דונם מחושב</th></tr></thead><tbody>
        ${d.landuse.map((r) => `<tr><td>${esc(r.name ?? 'ללא שם')}</td><td><bdi>${fmtNum(r.cells)}</bdi></td><td><bdi>${fmtNum(r.legal_dunam)}</bdi></td><td><bdi>${fmtNum(r.computed_dunam)}</bdi></td></tr>`).join('')}</tbody></table>`
    : '<p class="box gap">לא נמצאו ייעודי קרקע במאגר לתוכנית זו.</p>';
  const entitiesHtml = d.entities.length
    ? `<table><thead><tr><th>סימון בתוכנית</th><th>כמות</th><th>שטח (מ"ר)</th><th>אורך (מ')</th></tr></thead><tbody>
        ${d.entities.map((r) => `<tr><td>${esc(r.name ?? 'ללא שם')}</td><td><bdi>${fmtNum(r.n)}</bdi></td><td><bdi>${fmtNum(r.area_m2)}</bdi></td><td><bdi>${fmtNum(r.length_m)}</bdi></td></tr>`).join('')}</tbody></table>`
    : '';

  const docsHtml = d.documents.length
    ? `<table><thead><tr><th>מסמך</th><th>שם קובץ</th><th>גודל</th><th>נשמר במערכת</th></tr></thead><tbody>
        ${d.documents.map((x) => `<tr><td>${esc(DOC_TYPES[x.doc_type] ?? 'מסמך')}</td><td><bdi>${esc(x.file_name ?? '—')}</bdi></td><td><bdi>${x.size_bytes ? `${fmtNum(Math.round(Number(x.size_bytes) / 1024))} KB` : '—'}</bdi></td><td>${fmtDateTime(x.created_at)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="box gap">לא הועלו מסמכי תוכנית למערכת. הניתוח מבוסס על נתוני המאגר בלבד; כדאי להוריד את התקנון מאתר מבא"ת ולהעלות אותו.</p>';

  const noticesHtml = d.notices.length
    ? `<table><thead><tr><th>ועדה</th><th>תאריך</th><th>סוג</th><th>תיאור</th></tr></thead><tbody>
        ${d.notices.map((n) => `<tr><td>${esc(n.committee_name)}</td><td><bdi>${fmtDate(n.publication_date)}</bdi></td><td>${esc(n.doc_type ?? '—')}</td><td>${esc(n.description ?? '')}</td></tr>`).join('')}</tbody></table>
       <div class="src">מקור: אתרי הוועדות המקומיות (מערכת קומפלוט), נקרא לאחרונה ${fmtDateTime(d.notices[0]?.last_seen_at)}</div>`
    : '';

  const eventsHtml = d.events.length
    ? `<table><thead><tr><th>זוהה</th><th>תאריך במקור</th><th>שינוי</th></tr></thead><tbody>
        ${d.events.slice(0, 15).map((e) => `<tr><td>${fmtDateTime(e.detected_at)}</td><td><bdi>${fmtDate(e.source_date)}</bdi></td><td>${esc(e.title)}</td></tr>`).join('')}</tbody></table>`
    : '';

  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>תוכנית ${esc(p.plan_number)} · מסמך העברה · PlanGuard AI</title>
<style>
${REPORT_CSS}</style></head><body>
<div class="toolbar" role="toolbar" aria-label="פעולות מסמך"><span>לשמירה כקובץ PDF בחרו "שמירה כ-PDF" בחלון ההדפסה</span><button type="button" id="pg-print">שמירה כ-PDF / הדפסה</button></div>
<main class="sheet">
<header class="top">${LOGO_SVG}
  <div><div class="wordmark">PlanGuard <span>AI</span></div><div class="tagline">התראה מוקדמת וניתוח מבוסס ראיות לשינויי תכנון</div></div>
  <div class="doc-kind">מסמך העברה לתוכנית<br>הופק <bdi>${esc(generated)}</bdi> (שעון ישראל)</div>
</header>

<h1>${esc(p.name ?? 'ללא שם')}</h1>
<p class="sub">תוכנית <bdi dir="ltr">${esc(p.plan_number)}</bdi> · ${esc(p.municipality ?? '—')} · ${esc(p.status ?? '—')}</p>
<p class="box warn">מסמך עבודה לבדיקה מקצועית. אינו חוות דעת משפטית או תכנונית ואינו קובע פגיעה. כל מועד ונתון יש לאמת מול הפרסום הרשמי ומסמכי התוכנית. ערך שלא נמצא במקור מסומן כחסר.</p>

<h2>מועד התנגדות</h2>
${deadlineHtml}

<h2>פרטי התוכנית</h2>
<table><tbody>
<tr><th>מספר תוכנית</th><td><bdi dir="ltr">${esc(p.plan_number)}</bdi></td></tr>
<tr><th>שם</th><td>${esc(p.name ?? '—')}</td></tr>
<tr><th>מחוז / יישוב</th><td>${esc(p.district ?? '—')} / ${esc(p.municipality ?? '—')}</td></tr>
<tr><th>ועדה</th><td>${esc(p.committee ?? '—')}</td></tr>
<tr><th>סוג (סמכות)</th><td>${esc(p.authority_level ?? '—')}</td></tr>
<tr><th>סטטוס ושלב במקור</th><td>${esc(p.status ?? '—')}${p.stage ? ` · ${esc(p.stage)}` : ''}</td></tr>
<tr><th>שטח</th><td><bdi>${fmtNum(p.area_dunam)}</bdi> דונם (במקור)${p.area_m2_computed ? ` · <bdi>${fmtNum(Math.round(Number(p.area_m2_computed)))}</bdi> מ"ר (מחושב מהקו הכחול)` : ''}</td></tr>
${dateRows}
</tbody></table>
<div class="src">מקור: ${XPLAN} (מידע פתוח) · עודכן במקור ${fmtDateTime(p.source_updated_at)} · נקרא לאחרונה ${fmtDateTime(p.last_seen_at)}</div>
${p.objectives ? `<h3>מטרות ועיקרי הוראות (כלשון המקור)</h3><p class="objectives">${esc(p.objectives)}</p>` : '<p class="box gap">המקור אינו מפרט מטרות לתוכנית.</p>'}

<h2>נקודות אפשריות להתנגדות</h2>
${aiHtml}

<h2>בדיקה מול חוק התכנון והבנייה</h2>
${legalHtml}

<h2>מה התוכנית קובעת</h2>
${landuseHtml}
${entitiesHtml ? `<h3>סימונים בתוכנית</h3>${entitiesHtml}` : ''}
<div class="src">מקור: ${XPLAN}, שכבות ייעודי קרקע וסימונים · נבדק ${fmtDateTime(d.featuresCheckedAt)}. הערכים לא נבדקו מול התקנון.</div>

${eventsHtml ? `<h2>שינויים שזוהו</h2>${eventsHtml}` : ''}
${noticesHtml ? `<h2>פרסומי ועדה מקומית הקשורים לתוכנית</h2>${noticesHtml}` : ''}

<h2>מסמכים ומקור רשמי</h2>
${docsHtml}
${p.official_url ? `<p>עמוד התוכנית הרשמי: <bdi dir="ltr">${esc(p.official_url)}</bdi></p>` : ''}

<footer class="end">
הופק במערכת PlanGuard AI · ${esc(generated)} (שעון ישראל). המידע נאסף ממקורות ציבוריים: ${XPLAN} (מידע פתוח) ואתרי ועדות מקומיות.
המסמך אינו מחליף בדיקה של התוכנית המלאה ושל הפרסום ברשומות, ואינו ייעוץ משפטי.
</footer>
</main>
<script>document.getElementById('pg-print').addEventListener('click',function(){window.print()});</script>
</body></html>`;
}
