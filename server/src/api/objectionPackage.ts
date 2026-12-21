// Objection package for one case: what the official online filing asks for, a checklist, and a draft of the
// "objection details file" built only from cited points. The member files it themselves; nothing is filed from here.
// The details file is published by the planning institution, so it carries no personal details (placeholders only).
import { LOGO_SVG } from './logo.ts';
import { REPORT_CSS, esc, fmtDate, fmtDateTime, refLabel, STRENGTH_ORDER } from './planReport.ts';
import type { LegalResult } from '../ai/legal.ts';

type Row = Record<string, any>;

export const FILING_SERVICE_URL = 'https://www.gov.il/he/service/filing-objection';
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const isoDay = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

export interface ObjectionPackageInput {
  kase: Row; plan: Row; deadlines: Row[]; analysis: Row | null; legal: LegalResult[];
  evidence: { id: string; label: string; source: string }[]; documents: Row[]; objections: Row[]; today: string; generatedAt?: Date;
}

const fill = (text: string) => `<span class="fill">[${esc(text)}]</span>`;

export function renderObjectionPackage(d: ObjectionPackageInput): string {
  const p = d.plan;
  const ev = new Map(d.evidence.map((e) => [e.id, e]));
  const docs = new Map(d.documents.map((x) => [Number(x.id), x]));
  const generated = fmtDateTime(d.generatedAt ?? new Date());
  const local = /מקומית/.test(String(p.authority_level ?? ''));

  // Deadline: never presented as verified unless it was.
  const dl = d.deadlines.find((x) => x.deadline);
  let deadline: string;
  if (dl) {
    deadline = `<div class="box ${dl.verification_state === 'verified' ? 'ok' : 'warn'}">אחרון להגשה לפי המקור: <strong><bdi>${fmtDate(dl.deadline)}</bdi></strong>${isoDay(dl.deadline) < d.today ? ' (חלף לפי המקור)' : ''}.
      ${dl.verification_state === 'verified' ? 'אומת מול הפרסום הרשמי.' : '<strong>דרוש אימות</strong> מול ההודעה הרשמית על ההפקדה ובדיקת הארכות.'}
      <span class="src">מקור: שדה "מועד אחרון להתנגדויות", מאגר התוכניות של מנהל התכנון</span></div>`;
  } else if (p.last_publication_date && /הפקדה/.test(String(p.status ?? '')) && !/במילוי תנאים/.test(String(p.status ?? ''))) {
    const est = addDays(isoDay(p.last_publication_date), 60);
    deadline = `<div class="box warn">המקור לא מציין מועד. <strong>הערכה בלבד:</strong> 60 יום מהפרסום האחרון (<bdi>${fmtDate(p.last_publication_date)}</bdi>) הם <strong><bdi>${fmtDate(est)}</bdi></strong>.${est < d.today ? ' לפי ההערכה ייתכן שהמועד כבר חלף, אבל ייתכנו הארכה או פרסום מאוחר יותר.' : ''} <strong>דרוש אימות</strong>.</div>`;
  } else {
    deadline = `<div class="box gap">אין עדיין מועד להתנגדות: התוכנית לא בשלב הפקדה לפי המקור (${esc(p.status ?? 'סטטוס לא ידוע')}). ההגשה אפשרית רק אחרי פרסום ההפקדה.</div>`;
  }

  // Points for the details file: the cited AI points (strongest first) and legal results marked as a possible gap.
  const a = d.analysis?.status === 'succeeded' ? d.analysis.result : null;
  const points: Row[] = [...(a?.points ?? [])].filter((x: Row) => (x.evidence_refs ?? []).length)
    .sort((x: Row, y: Row) => (STRENGTH_ORDER[x.strength] ?? 9) - (STRENGTH_ORDER[y.strength] ?? 9));
  const gaps = d.legal.filter((r) => r.status === 'possible_gap');
  const pointsHtml = points.length || gaps.length ? [
    ...points.map((pt, i) => `<div class="point"><div class="point-head"><span class="num">${i + 1}</span><strong>${esc(pt.title)}</strong><span class="chip">${esc(pt.category)}</span></div>
      <p>${esc(pt.concern)}</p>
      ${pt.what_to_verify ? `<p class="note">לבדוק לפני הגשה: ${esc(pt.what_to_verify)}</p>` : ''}
      <p>${fill('להשלמה: איך זה נוגע לנכס או לעניין שלכם, בלי פרטים מזהים')}</p>
      <span class="src">ראיות: ${(pt.evidence_refs ?? []).map((r: string) => esc(refLabel(r, ev, docs))).join(' · ')}</span></div>`),
    ...gaps.map((r, i) => `<div class="point"><div class="point-head"><span class="num">${points.length + i + 1}</span><strong>${esc(r.title)}</strong><span class="chip">${esc(r.section)}</span></div>
      <p>${esc(r.finding_he)}</p><p class="note">המלצה: ${esc(r.recommendation_he)}</p>
      <span class="src">מקור: ${esc(r.law)}, ${esc(r.section)} · ראיות: ${r.evidence_refs.map((x) => esc(refLabel(x, ev, docs))).join(' · ')}</span></div>`),
  ].join('') : `<p class="box gap">אין עדיין נקודות עם ראיות לתוכנית זו. אפשר להפעיל ניתוח מכרטיס התוכנית, או לנסח את הטענות בעצמכם כאן:</p><p>${fill('הטענות, כל טענה בפסקה נפרדת')}</p>`;

  const known = d.objections.length ? `<table><thead><tr><th>מי הגיש</th><th>תאריך</th><th>מקור</th><th>הערה</th></tr></thead><tbody>
      ${d.objections.map((o) => `<tr><td>${o.filed_by === 'us' ? 'אנחנו' : esc(o.filer_label ?? 'גורם אחר')}</td><td><bdi>${fmtDate(o.filed_on)}</bdi></td><td>${o.source_url ? `<bdi dir="ltr">${esc(o.source_url)}</bdi>` : 'נרשם בתיק'}</td><td>${esc(o.note ?? '')}</td></tr>`).join('')}</tbody></table>`
    : '<p class="box gap">לא נרשמו בתיק התנגדויות שהוגשו. רשימת ההתנגדויות שהוגשו לתוכניות של מנהל התכנון מופיעה בעמוד התוכנית במבא"ת.</p>';

  const box = '<span class="cb" aria-hidden="true">☐</span>';
  return `<!DOCTYPE html>
<html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>חבילת התנגדות · תוכנית ${esc(p.plan_number)} · PlanGuard AI</title>
<style>${REPORT_CSS}
.fill{background:#fff3d6;border-bottom:1px dashed #b7791f;padding:0 4px}
.cb{font-size:16px;margin-inline-end:6px}
ul.check{list-style:none;padding:0}ul.check li{margin:6px 0}
.note{color:#374151}
.page{break-before:page}
</style></head><body>
<div class="toolbar" role="toolbar" aria-label="פעולות מסמך"><span>לשמירה כקובץ PDF בחרו "שמירה כ-PDF" בחלון ההדפסה</span><button type="button" id="pg-print">שמירה כ-PDF / הדפסה</button></div>
<main class="sheet">
<header class="top">${LOGO_SVG}
  <div><div class="wordmark">PlanGuard <span>AI</span></div><div class="tagline">חבילת התנגדות: טיוטה להכנה ולבדיקה</div></div>
  <div class="doc-kind">חבילת התנגדות<br>הופק <bdi>${esc(generated)}</bdi> (שעון ישראל)</div>
</header>
<h1>${esc(p.name ?? 'ללא שם')}</h1>
<p class="sub">תוכנית <bdi dir="ltr">${esc(p.plan_number)}</bdi> · ${esc(p.municipality ?? '—')} · ${esc(p.status ?? '—')}</p>
<p class="box warn">טיוטה בלבד, לא ייעוץ משפטי. המערכת לא מגישה התנגדות. את ההגשה עושים בעצמכם או דרך עורך דין, אחרי בדיקה מקצועית של כל טענה מול מסמכי התוכנית.</p>

<h2>מועד</h2>
${deadline}

<h2>לאן ואיך מגישים</h2>
${local
    ? `<p>התוכנית בסמכות ועדה מקומית: מגישים לוועדה המקומית (${esc(p.committee ?? 'לפי הודעת ההפקדה')}) ועותק לוועדה המחוזית (סעיף 103). את הדרך המדויקת (מקוון, דואר, מסירה) בודקים בהודעת ההפקדה.</p>`
    : `<p>בתוכניות שמקדם מנהל התכנון מגישים באתר השירות הממשלתי <bdi dir="ltr">${esc(FILING_SERVICE_URL)}</bdi>, בהזדהות אישית במערכת ההזדהות הלאומית. השירות ללא תשלום, ומאשרים את ההגשה בדואר אלקטרוני עם מספר פנייה.</p>`}
<p class="src">מקור: דף השירות "הגשת בקשת התנגדות לתוכנית של מינהל התכנון" ב-gov.il; חוק התכנון והבנייה, סעיפים 100–103.</p>

<h2>רשימת תיוג לפני הגשה</h2>
<ul class="check">
  <li>${box}<strong>קובץ פירוט ההתנגדות</strong> (הטיוטה בעמוד הבא). הקובץ מתפרסם לציבור, ולכן לא כותבים בו תעודת זהות, טלפון או כתובת מגורים.</li>
  <li>${box}<strong>תצהיר עורך דין</strong> שמאמת את העובדות שעליהן ההתנגדות נשענת.</li>
  <li>${box}<strong>ייפוי כוח</strong> חתום מכל מי שמיוצג, אם מגיש נציג או עורך דין.</li>
  <li>${box}<strong>התנגדות בעניין ציבורי</strong> (מורשת, טבע, נוף, סביבה): אפשר להגיש כקבוצה דרך נציג אחד, עם דף חתימות של כל המתנגדים.</li>
  <li>${box}<strong>התנגדות בעניין אישי או רכושי</strong> (למשל ירידת ערך): לכל מיוצג תצהיר נפרד עם פרטיו.</li>
  <li>${box}<strong>יותר מ־20 מתנגדים:</strong> פרטיהם בטופס האקסל שבאתר השירות.</li>
  <li>${box}<strong>אימות המועד</strong> מול הודעת ההפקדה ובדיקה שלא ניתנה הארכה.</li>
  <li>${box}<strong>מסמכי התוכנית</strong> (תקנון ותשריט) הורדו ונבדקו מול כל טענה.</li>
</ul>
<p class="src">הרשימה לפי דף השירות ב-gov.il כפי שנקרא ב-21.12.2026. דרישות עשויות להשתנות; הנוסח באתר השירות קובע.</p>

<h2>התנגדויות שכבר ידוע שהוגשו</h2>
${known}

<section class="page">
<h2>טיוטת קובץ פירוט ההתנגדות</h2>
<p class="box info">זה הקובץ שמצרפים להגשה. כל טענה כאן נשענת על ראיה מהמערכת. מה שמסומן בצהוב משלימים בעצמכם. אין לכלול פרטים מזהים.</p>
<h3>התנגדות לתוכנית <bdi dir="ltr">${esc(p.plan_number)}</bdi>: ${esc(p.name ?? '')}</h3>
<p><strong>המתנגדים:</strong> ${fill('תיאור כללי בלבד, למשל "בעלי דירות ברחוב הסמוך לתוכנית"')}</p>
<p><strong>הזיקה לתוכנית:</strong> ${fill('איך התוכנית נוגעת לכם: מרחק, נכס, שימוש, בלי פרטים מזהים')}</p>
<h3>הטענות</h3>
${pointsHtml}
<h3>מה מבקשים מהוועדה</h3>
<p>${fill('הסעד המבוקש: למשל לדחות את התוכנית, לשנות סעיף מסוים, להוסיף שטח ציבורי, לשמר עצים')}</p>
<p><strong>מסמכים מצורפים:</strong> ${fill('תמונות, חוות דעת, מפות')}</p>
</section>

<footer class="end">הופק במערכת PlanGuard AI · ${esc(generated)} (שעון ישראל). טיוטה למילוי ולבדיקה מקצועית. אינה ייעוץ משפטי ואינה מוגשת מכאן.</footer>
</main>
<script>document.getElementById('pg-print').addEventListener('click',function(){window.print()});</script>
</body></html>`;
}
