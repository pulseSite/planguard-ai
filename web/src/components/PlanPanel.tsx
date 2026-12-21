import { Fragment, useEffect, useState } from 'react';
import { ObjectionPoints } from './ObjectionPoints';
import { PlanDocuments } from './PlanDocuments';
import type { ApiClient } from '../lib/api';
import { EVENT_LABELS, SIG_LABELS, STATE_LABELS, daysUntil, fmtDate, fmtDateTime, fmtNum, todayIsrael } from '../lib/format';
import { IconClose, IconExternal, IconFile } from './icons';
import { CaseStatusChip } from './CaseStatusChip';
import { PlanContext, PlanObjections, PlanTimeline } from './Extras';

const DATE_LABELS: Record<string, string> = {
  received: 'קבלת תוכנית', threshold: 'עמידה בתנאי סף', deposit_discussion: 'דיון בהפקדה',
  newspaper_publication: 'פרסום בעיתונים', gazette_publication: 'פרסום ברשומות', objection_deadline: 'אחרון להתנגדויות',
  last_deposit: 'אחרון להפקדה', approval_discussion: 'דיון באישור', last_update: 'עדכון אחרון במקור',
};

/** Entity names in a plan that usually matter to neighbours. Shown as "השפעה אפשרית", never as harm. */
const ATTENTION = ['הריסה', 'לביטול', 'ביטול', 'עקירה', 'להעתקה', 'עתיקות', 'ארכיאולוג', 'שימור', 'זיקת הנאה', 'פשט הצפה', 'הצפה',
  'קו חשמל', 'קו גז', 'דלק', 'מסדרון תשתיות', 'מגבלות בניה', 'תחום השפעה', 'מנהרה', 'גשר', 'מסילה', 'הסעת המונים', 'איחוד וחלוקה'];

export function PlanPanel(props: { api: ApiClient; planNumber: string; onClose: () => void; onOpenCase: (id: string) => void }) {
  const { api, planNumber } = props;
  const [d, setD] = useState<any>(null);
  const [impacts, setImpacts] = useState<any>(null);
  const [features, setFeatures] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setD(null); setImpacts(null); setFeatures(null); setError(null);
    const n = encodeURIComponent(planNumber);
    api.get(`/api/plans/${n}`).then(setD).catch((e) => setError(e.message));
    api.get(`/api/plans/${n}/features`).then(setFeatures).catch(() => setFeatures({ error: true }));
    api.get(`/api/plans/${n}/impacts`).then(setImpacts).catch(() => setImpacts({ coverage: 'error', items: [] }));
  }, [api, planNumber]);

  const p = d?.plan;
  const latest = d?.versions?.[0]?.fields_json;
  const deadline = d?.deadlines?.[0];
  const today = todayIsrael();

  const [reportBusy, setReportBusy] = useState(false);
  // Handoff document: opened in a new window (synchronously, so it isn't blocked), filled from the API, then the
  // print dialog offers "save as PDF". The API needs the login token, so the page can't be opened by plain link.
  const openReport = async () => {
    const w = window.open('', '_blank');
    if (!w) { setError('הדפדפן חסם חלון חדש. אפשרו חלונות קופצים לאתר ונסו שוב.'); return; }
    w.document.write('<p dir="rtl" style="font-family:Arial,sans-serif;padding:24px">מכין את המסמך…</p>');
    setReportBusy(true);
    try {
      const html = await api.text(`/api/plans/${encodeURIComponent(planNumber)}/report`);
      w.document.open(); w.document.write(html); w.document.close();
      setTimeout(() => { try { w.focus(); w.print(); } catch { /* user can press the button in the page */ } }, 600);
    } catch (e: any) { w.close(); setError(e.message); } finally { setReportBusy(false); }
  };

  const openCase = async () => {
    if (d.cases?.[0]) return props.onOpenCase(d.cases[0].id);
    setBusy(true);
    try { const k = await api.post('/api/cases', { plan_number: planNumber }); props.onOpenCase(k.id); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <aside className="panel" aria-label="כרטיס תוכנית" aria-busy={!d}>
      <div className="panel-head">
        <span className="grip" aria-hidden="true" />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
          <div>
            <bdi className="num ltr muted small">{planNumber}</bdi>
            <h2>{p?.name ?? (error ? 'שגיאה' : 'טוען…')}</h2>
          </div>
          <button className="btn ghost" aria-label="סגירת כרטיס התוכנית" onClick={props.onClose}><IconClose /></button>
        </div>
        {p && (
          <div className="actions" style={{ marginTop: 8 }}>
            <span className="status-chip">{p.status ?? 'סטטוס לא ידוע'}{p.stage ? ` · ${p.stage}` : ''}</span>
            {p.is_fixture && <span className="fixture-tag">נתון בדיקה (fixture)</span>}
          </div>
        )}
        {p?.status === 'במילוי תנאים להפקדה' && (
          <div className="verify" role="note" style={{ marginTop: 8 }}>
            <strong>התראה מוקדמת: בדרך להפקדה.</strong> לפי המקור הוחלט להפקיד את התוכנית, והיא במילוי תנאים להפקדה. עוד אין מועד להתנגדות; הוא יתחיל עם פרסום ההפקדה.
            <div className="evidence">מקור: שלב התוכנית במאגר התוכניות של מנהל התכנון</div>
          </div>
        )}
      </div>

      {error && <section><div className="err" role="alert">{error}</div></section>}
      {!d && !error && <section role="status" aria-label="טוען">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}</section>}

      {p && <>
        <section aria-labelledby="pp-deadline">
          <h3 id="pp-deadline">מועד התנגדות</h3>
          {deadline ? (
            deadline.verification_state === 'verified' ? (
              <div className="ok-box">אחרון להגשת התנגדויות: <strong className="num">{fmtDate(deadline.deadline)}</strong> (אומת)</div>
            ) : (
              <div className="verify" role="note">
                לפי מאגר התוכניות של מנהל התכנון: אחרון להתנגדויות <strong className="num">{fmtDate(deadline.deadline)}</strong>
                {deadline.deadline >= today ? <> (בעוד <bdi className="num">{daysUntil(deadline.deadline)}</bdi> ימים לפי המקור)</> : ' (חלף לפי המקור)'}.
                <br /><strong>דרוש אימות</strong> מול הפרסום הרשמי (רשומות / עיתונות / אתר הוועדה) ובדיקת הארכות.
                <div className="evidence">מקור: שדה "מועד אחרון להתנגדויות" במאגר התוכניות של מנהל התכנון · נבדק {fmtDateTime(deadline.checked_at)}</div>
              </div>
            )
          ) : (
            <div className="gap-box">לא פורסם מועד התנגדות במקור. אין להסיק מכך שאין מועד או שהוא חלף.</div>
          )}
        </section>

        <PlanTimeline api={api} planNumber={planNumber} />

        <PlanObjections api={api} planNumber={planNumber} />

        <section aria-labelledby="pp-what">
          <h3 id="pp-what">מה השתנה</h3>
          {d.events.length ? (
            <ul className="timeline">
              {d.events.map((e: any) => (
                <li key={e.id}>
                  <div><span className={`sig ${e.significance}`}>{SIG_LABELS[e.significance]}</span> {EVENT_LABELS[e.event_type]}</div>
                  <div>{e.title}</div>
                  {e.event_type === 'quantities_changed' && (
                    <ul className="small">{e.detail.changes?.map((c: any) => <li key={c.field}>{c.label}: <bdi className="num">{fmtNum(c.from)}</bdi> ← <bdi className="num">{fmtNum(c.to)}</bdi> {c.unit}</li>)}</ul>
                  )}
                  {e.event_type !== 'quantities_changed' && e.detail?.from_status && <div className="small muted">מ: {e.detail.from_status} · אל: {e.detail.to_status}</div>}
                  <div className="evidence">זוהה {fmtDateTime(e.detected_at)} · תאריך במקור {fmtDate(e.source_date)}</div>
                </li>
              ))}
            </ul>
          ) : <div className="muted small">לא זוהו שינויים מאז הקליטה הראשונה.</div>}
        </section>

        <ObjectionPoints api={api} planNumber={planNumber} />

        <section aria-labelledby="pp-plan-sets">
          <h3 id="pp-plan-sets">מה התוכנית קובעת</h3>
          {!features ? <div className="skeleton" /> : features.error ? <div className="gap-box">לא ניתן לטעון את שכבות התוכנית כרגע.</div> :
            !features.checked_at ? <div className="gap-box">שכבות התוכנית (ייעודי קרקע וסימונים) עדיין לא נקראו מהמקור לתוכנית זו.</div> :
            !features.landuse.length && !features.entities.length ? <div className="gap-box">במאגר התוכניות של מנהל התכנון אין ייעודי קרקע או סימונים לתוכנית זו. אין להסיק מכך שאין שינויים: יש לבדוק בתשריט ובהוראות.</div> : (
              <>
                {(() => {
                  const flagged = features.entities.filter((e: any) => ATTENTION.some((w) => (e.name ?? '').includes(w)));
                  return flagged.length ? (
                    <div className="verify" role="note" style={{ marginBottom: 8 }}>
                      <strong>סימונים בתוכנית עם השפעה אפשרית:</strong>
                      <ul style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>
                        {flagged.map((e: any, i: number) => <li key={i}>{e.name}: <bdi className="num">{fmtNum(e.n)}</bdi>{e.area_m2 ? <> · <bdi className="num">{fmtNum(e.area_m2)}</bdi> מ"ר</> : null}{e.length_m ? <> · <bdi className="num">{fmtNum(e.length_m)}</bdi> מ׳</> : null}</li>)}
                      </ul>
                      <div className="evidence">כפי שסומן בתוכנית עצמה. השפעה אפשרית בלבד, לא קביעה של פגיעה. יש לבדוק בתשריט ובהוראות.</div>
                    </div>
                  ) : null;
                })()}
                {!!features.landuse.length && (
                  <table className="data">
                    <caption className="sr-only">ייעודי קרקע בתוכנית</caption>
                    <thead><tr><th scope="col">ייעוד קרקע</th><th scope="col">תאי שטח</th><th scope="col">שטח (דונם)</th></tr></thead>
                    <tbody>{features.landuse.map((l: any, i: number) => (
                      <tr key={i}><td>{l.name ?? '—'}</td><td><bdi className="num">{fmtNum(l.cells)}</bdi></td>
                        <td><bdi className="num">{fmtNum(l.legal_dunam ?? l.computed_dunam)}</bdi>{l.legal_dunam == null && l.computed_dunam != null ? ' (מחושב)' : ''}</td></tr>
                    ))}</tbody>
                  </table>
                )}
                {!!features.entities.length && (
                  <details style={{ marginTop: 8 }}>
                    <summary className="small">כל הסימונים בתוכנית ({fmtNum(features.entities.length)} סוגים)</summary>
                    <table className="data"><tbody>{features.entities.map((e: any, i: number) => (
                      <tr key={i}><td>{e.name ?? '—'}</td><td><bdi className="num">{fmtNum(e.n)}</bdi></td></tr>
                    ))}</tbody></table>
                  </details>
                )}
                <p className="evidence" style={{ marginTop: 8 }}>מקור: שכבות ייעודי הקרקע והסימונים במאגר התוכניות של מנהל התכנון (מידע פתוח) · עדכון במקור {fmtDate(features.source_updated_at)} · נקלט {fmtDateTime(features.captured_at)}</p>
              </>
            )}
        </section>

        <PlanContext api={api} planNumber={planNumber} />

        <section aria-labelledby="pp-facts">
          <h3 id="pp-facts">מצב מאושר / מוצע (נתוני המקור)</h3>
          {d.facts.length ? (
            <table className="data">
              <caption className="sr-only">כמויות התוכנית</caption>
              <thead><tr><th scope="col">נתון</th><th scope="col">מצב</th><th scope="col">ערך</th></tr></thead>
              <tbody>
                {d.facts.map((f: any, i: number) => (
                  <tr key={i}><td>{f.field}<div className="evidence">מקור: טבלת הכמויות במאגר התוכניות של מנהל התכנון</div></td><td>{STATE_LABELS[f.state]}</td><td><bdi className="num">{fmtNum(f.value)}</bdi> {f.unit}</td></tr>
                ))}
              </tbody>
            </table>
          ) : <div className="gap-box">אין נתוני כמויות בשדות המקור. מצב מאושר/מוצע מלא דורש חילוץ מהתקנון (טרם בוצע).</div>}
          <p className="evidence" style={{ marginTop: 8 }}>הערכים מגיעים ממאגר התוכניות של מנהל התכנון כפי שהם ולא נבדקו מול התקנון. מצב מאושר בתוכנית אינו בהכרח המצב הקיים בשטח.</p>
        </section>

        <section aria-labelledby="pp-details">
          <h3 id="pp-details">פרטים</h3>
          <dl className="kv">
            <dt>מחוז</dt><dd>{p.district ?? '—'}</dd>
            <dt>יישוב</dt><dd>{p.municipality ?? '—'}</dd>
            <dt>ועדה</dt><dd>{p.committee ?? '—'}</dd>
            <dt>סוג</dt><dd>{p.authority_level ?? '—'}</dd>
            <dt>שטח</dt><dd><bdi className="num">{fmtNum(p.area_dunam)}</bdi> דונם (במקור) · <bdi className="num">{fmtNum(Math.round(p.area_m2_computed ?? 0))}</bdi> מ"ר (מחושב)</dd>
            {latest && Object.entries(latest.dates ?? {}).filter(([, v]) => v).map(([k, v]) => (
              <Fragment key={k}><dt>{DATE_LABELS[k] ?? 'תאריך בתוכנית'}</dt><dd className="num">{fmtDate(v as string)}</dd></Fragment>
            ))}
          </dl>
          {p.objectives && <><h3 style={{ marginTop: 12 }}>מטרות התוכנית (כלשון המקור)</h3><p className="small" style={{ margin: 0, whiteSpace: 'pre-line' }}>{p.objectives}</p></>}
        </section>

        <section aria-labelledby="pp-near">
          <h3 id="pp-near">מבנים סמוכים</h3>
          {!impacts ? <div className="skeleton" /> :
            impacts.coverage === 'no_buildings_layer' ? <div className="gap-box">שכבת מבנים/כתובות עדיין לא מחוברת ממקור מורשה, ולכן לא מוצגים מבנים סמוכים. אין בכך קביעה שאין מבנים בסביבה.</div> :
            impacts.coverage === 'no_buildings_in_range' ? <div className="gap-box">לא נמצאו מבנים בשכבה המחוברת בטווח 500 מ׳. ייתכן שהכיסוי חלקי באזור זה.</div> :
            impacts.coverage !== 'ok' ? <div className="gap-box">ניתוח מרחבי לא זמין לתוכנית זו.</div> : (
              <>
                <table className="data"><thead><tr><th>מבנה / כתובת</th><th>מרחק מהגבול</th><th>טווח</th></tr></thead>
                  <tbody>{impacts.items.slice(0, 50).map((b: any) => <tr key={b.id}><td>{b.public_address ?? b.building_ref}</td><td><bdi className="num">{fmtNum(b.distance_m)}</bdi> מ׳{b.overlaps_plan ? ' (בתוך הקו הכחול)' : ''}</td><td>עד {b.band_m} מ׳</td></tr>)}</tbody>
                </table>
                <p className="evidence">{impacts.disclaimer}</p>
              </>
            )}
        </section>

        <section aria-labelledby="pp-docs">
          <h3 id="pp-docs">מסמכים ומקור רשמי</h3>
          <PlanDocuments api={api} planNumber={planNumber} documents={d.documents} onUploaded={() => api.get(`/api/plans/${encodeURIComponent(planNumber)}`).then(setD)} />
          <div className="actions" style={{ marginTop: 8 }}>
            {p.official_url && <a className="btn" href={p.official_url} target="_blank" rel="noopener noreferrer"><IconExternal size={18} />פתיחה במבא"ת</a>}
          </div>
          <p className="evidence">{p.source_attribution} · רישיון {p.source_license} · נקלט {fmtDateTime(p.first_seen_at)} · נראה לאחרונה {fmtDateTime(p.last_seen_at)}</p>
          <p className="evidence">{p.coverage_note}</p>
        </section>

        <section>
          <div className="actions">
            <button className="btn" onClick={openReport} disabled={reportBusy}><IconFile size={18} />{reportBusy ? 'מכין מסמך…' : 'מסמך PDF להעברה'}</button>
            <button className="btn primary" onClick={openCase} disabled={busy}>{d.cases?.[0] ? 'מעבר לתיק הפעולה' : busy ? 'פותח…' : 'פתיחת תיק פעולה'}</button>
            {d.cases?.[0] && <span>סטטוס התיק: <CaseStatusChip status={d.cases[0].status} /></span>}
          </div>
        </section>
      </>}
    </aside>
  );
}
