import { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/api';
import { EVENT_LABELS, SIG_LABELS, fmtDate, fmtDateTime, fmtNum, fmtRelative } from '../lib/format';
import { IconExternal } from './icons';

/** Open a server-rendered document (needs the login token) in a new window and offer "save as PDF". */
export async function openHtmlDoc(api: ApiClient, path: string, onError: (m: string) => void) {
  const w = window.open('', '_blank');
  if (!w) { onError('הדפדפן חסם חלון חדש. אפשרו חלונות קופצים לאתר ונסו שוב.'); return; }
  w.document.write('<p dir="rtl" style="font-family:Arial,sans-serif;padding:24px">מכין את המסמך…</p>');
  try {
    const html = await api.text(path);
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(() => { try { w.focus(); w.print(); } catch { /* the page has its own button */ } }, 600);
  } catch (e: any) { w.close(); onError(e.message); }
}

// ───────────────────────────── What else applies here ─────────────────────────────
export function PlanContext(props: { api: ApiClient; planNumber: string }) {
  const { api, planNumber } = props;
  const [d, setD] = useState<any>(null);
  const load = (refresh = false) => {
    setD(null);
    api.get(`/api/plans/${encodeURIComponent(planNumber)}/context`, refresh ? { refresh: 1 } : undefined).then(setD).catch((e) => setD({ error: e.message }));
  };
  useEffect(() => { load(); }, [api, planNumber]);
  const ctx = d?.context;
  return (
    <section aria-labelledby="pp-context">
      <h3 id="pp-context">מה עוד חל במקום</h3>
      {!d ? <div role="status" aria-label="בודק שכבות"><div className="skeleton" /><p className="small muted">בודק שכבות ציבוריות של מנהל התכנון…</p></div> : d.error ? <div className="gap-box">לא ניתן לבדוק כרגע: {d.error}</div> : (
        <>
          {d.renewal?.length > 0 && (
            <div className="verify" role="note" style={{ marginBottom: 8 }}>
              <strong>מתחם התחדשות עירונית מוכרז</strong> שמקושר לתוכנית הזו:
              <ul style={{ margin: '4px 0 0', paddingInlineStart: 18 }}>
                {d.renewal.map((x: any) => <li key={x.complex_no}>{x.name ?? `מתחם ${x.complex_no}`} ({x.city}) · {x.status ?? 'סטטוס לא ידוע'}{x.track ? ` · מסלול ${x.track}` : ''}{x.declared_on ? ` · הוכרז ${fmtDate(x.declared_on)}` : ''}{x.is_fixture && <span className="fixture-tag">נתון בדיקה</span>}</li>)}
              </ul>
              <div className="evidence">מקור: משרד הבינוי והשיכון, מאגר המתחמים המוכרזים (מידע פתוח) · נקלט {fmtDateTime(d.renewal[0].fetched_at)}</div>
            </div>
          )}
          {ctx === null ? <div className="gap-box">לתוכנית אין גבול במפה במקור, ולכן אי אפשר לבדוק מה חל במקום.</div> : (
            <>
              {!ctx.items.length && !ctx.errors.length && <div className="gap-box">בשכבות שנבדקו לא נמצא דבר נוסף שחל במקום. השכבות לא כוללות הכול (למשל תוכניות מקומיות ישנות), ולכן אין להסיק מכך שאין מגבלות.</div>}
              {!!ctx.items.length && (
                <table className="data">
                  <caption className="sr-only">שכבות ציבוריות שחלות במקום</caption>
                  <thead><tr><th scope="col">שכבה</th><th scope="col">מה נמצא</th></tr></thead>
                  <tbody>{ctx.items.map((it: any) => (
                    <tr key={it.key}>
                      <td>{it.label}<div className="evidence">{it.relation}</div></td>
                      <td>{it.names.length ? <ul style={{ margin: 0, paddingInlineStart: 16 }}>{it.names.map((n: string) => <li key={n}>{n}</li>)}</ul> : <span><bdi className="num">{fmtNum(it.count)}</bdi> {it.key === 'tree_canopy' ? 'אזורי חופות עצים' : 'אזורים'}</span>}
                        {it.note && <div className="evidence">{it.note}</div>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
              {!!ctx.errors.length && <div className="gap-box" style={{ marginTop: 6 }}>לא ענו כרגע: {ctx.errors.map((e: any) => e.label).join(', ')}. אפשר לנסות שוב.</div>}
              <p className="evidence" style={{ marginTop: 6 }}>{d.disclaimer} · נבדק {fmtDateTime(ctx.checked_at)}{' '}
                <button className="btn ghost small" onClick={() => load(true)}>בדיקה מחדש</button></p>
            </>
          )}
        </>
      )}
    </section>
  );
}

// ───────────────────────────── Timeline ─────────────────────────────
const VER_LABEL: Record<string, string> = { source: 'לפי המקור', needs_verification: 'דרוש אימות', verified: 'אומת', member: 'נרשם בתיק', gap: 'חסר במקור' };
export function PlanTimeline(props: { api: ApiClient; planNumber: string; reloadKey?: unknown }) {
  const { api, planNumber } = props;
  const [d, setD] = useState<any>(null);
  useEffect(() => { setD(null); api.get(`/api/plans/${encodeURIComponent(planNumber)}/timeline`).then(setD).catch((e) => setD({ error: e.message })); }, [api, planNumber, props.reloadKey]);
  return (
    <section aria-labelledby="pp-timeline">
      <h3 id="pp-timeline">ציר הזמן</h3>
      {!d ? <div className="skeleton" /> : d.error ? <div className="gap-box">לא ניתן לטעון את ציר הזמן: {d.error}</div> : !d.steps.length ? <div className="gap-box">אין עדיין תאריכים במקור לתוכנית זו.</div> : (
        <ol className="tl">
          {d.steps.map((s: any, i: number) => (
            <li key={i} className={`tl-${s.kind}${s.future ? ' tl-future' : ''}`}>
              <div className="tl-date num">{s.date ? fmtDate(s.date) : 'צפוי'}</div>
              <div className="tl-body">
                <div>{s.label} <span className={`tl-ver tl-ver-${s.verification}`}>{VER_LABEL[s.verification]}</span></div>
                {s.detail && <div className="small muted">{s.detail}</div>}
                <div className="evidence">{s.source}{s.source_url && <> · <a href={s.source_url} target="_blank" rel="noopener noreferrer">מקור</a></>}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ───────────────────────────── Objections (plan card) ─────────────────────────────
export function PlanObjections(props: { api: ApiClient; planNumber: string }) {
  const { api, planNumber } = props;
  const [d, setD] = useState<any>(null);
  useEffect(() => { setD(null); api.get(`/api/plans/${encodeURIComponent(planNumber)}/objections`).then(setD).catch(() => setD({ error: true })); }, [api, planNumber]);
  if (!d || d.error) return null;
  return (
    <section aria-labelledby="pp-objections">
      <h3 id="pp-objections">התנגדויות שהוגשו</h3>
      {d.stage.objections_stage && (
        <div className="verify" role="note" style={{ marginBottom: 8 }}>
          <strong>התוכנית בשלב ההתנגדויות לפי המקור</strong> ({d.stage.status}{d.stage.stage ? ` · ${d.stage.stage}` : ''}). זה אומר שהגיע שלב הדיון וההכרעה בהתנגדויות, לא בהכרח שהוגשה התנגדות.
          <div className="evidence">מקור: שלב התוכנית במאגר התוכניות של מנהל התכנון{d.stage.since ? ` · זוהה ${fmtDateTime(d.stage.since)}` : ''}</div>
        </div>
      )}
      {d.recorded.length ? (
        <ul className="timeline">
          {d.recorded.map((o: any) => (
            <li key={o.id}>
              <div><strong>{o.filed_by === 'us' ? 'הגשנו התנגדות' : `התנגדות של ${o.filer_label || 'גורם אחר'}`}</strong>{o.filed_on && <> · <span className="num">{fmtDate(o.filed_on)}</span></>}</div>
              {o.note && <div className="small">{o.note}</div>}
              <div className="evidence">נרשם בתיק {fmtDateTime(o.created_at)}{o.source_url && <> · <a href={o.source_url} target="_blank" rel="noopener noreferrer">מקור</a></>}</div>
            </li>
          ))}
        </ul>
      ) : <div className="gap-box">לא נרשמו התנגדויות בתיק. אם ידוע לכם על התנגדות, שלכם או של אחרים, אפשר לרשום אותה בתיק הפעולה.</div>}
      <p className="evidence" style={{ marginTop: 6 }}>{d.note}</p>
      {d.portal_url && <a className="btn" href={d.portal_url} target="_blank" rel="noopener noreferrer"><IconExternal size={18} />רשימת ההתנגדויות במבא"ת</a>}
    </section>
  );
}

// ───────────────────────────── Objections (case) ─────────────────────────────
export function CaseObjections(props: { api: ApiClient; caseId: string; items: any[]; portalUrl?: string | null; onChanged: () => void }) {
  const { api, caseId } = props;
  const [by, setBy] = useState<'us' | 'other'>('other');
  const [label, setLabel] = useState('');
  const [on, setOn] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      await api.post(`/api/cases/${caseId}/objections`, { filed_by: by, filer_label: by === 'other' ? label.trim() || null : null, filed_on: on || null, source_url: url.trim() || null, note: note.trim() || null });
      setLabel(''); setOn(''); setUrl(''); setNote(''); props.onChanged();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="card" aria-labelledby="c-obj">
      <h2 id="c-obj">התנגדויות שהוגשו</h2>
      {props.items.length ? (
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {props.items.map((o) => (
            <li key={o.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}>
              <div><strong>{o.filed_by === 'us' ? 'אנחנו' : o.filer_label || 'גורם אחר'}</strong>{o.filed_on && <> · <span className="num">{fmtDate(o.filed_on)}</span></>}</div>
              {o.note && <div className="small" style={{ whiteSpace: 'pre-line' }}>{o.note}</div>}
              <div className="evidence">נרשם {fmtDateTime(o.created_at)}{o.source_url && <> · <a href={o.source_url} target="_blank" rel="noopener noreferrer">מקור</a></>}
                {' '}<button className="btn ghost small" onClick={async () => { await api.delete(`/api/cases/${caseId}/objections/${o.id}`); props.onChanged(); }}>מחיקה</button></div>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">עוד לא נרשמה התנגדות.</p>}
      <form onSubmit={save}>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend className="small muted">מי הגיש</legend>
          <label style={{ marginInlineEnd: 12 }}><input type="radio" name="c-obj-by" checked={by === 'us'} onChange={() => setBy('us')} /> אנחנו</label>
          <label><input type="radio" name="c-obj-by" checked={by === 'other'} onChange={() => setBy('other')} /> גורם אחר</label>
        </fieldset>
        {by === 'other' && <div className="field"><label htmlFor="c-obj-label">שם הגורם (גוף ציבורי, ועד, ארגון. לא שם של אדם פרטי)</label>
          <input id="c-obj-label" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} placeholder="למשל: ועד השכונה, עמותה לשמירת הסביבה" /></div>}
        <div className="field"><label htmlFor="c-obj-on">תאריך ההגשה (אם ידוע)</label><input id="c-obj-on" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></div>
        <div className="field"><label htmlFor="c-obj-url">קישור למקור (לא חובה)</label><input id="c-obj-url" type="url" dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" /></div>
        <div className="field"><label htmlFor="c-obj-note">על מה ההתנגדות (לא חובה)</label><textarea id="c-obj-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {err && <div className="err" role="alert">{err}</div>}
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'שומר…' : 'רישום התנגדות'}</button>
      </form>
      <p className="evidence">בלי פרטים אישיים: לא שמות של אנשים פרטיים, טלפונים או כתובות. רשימת ההתנגדויות המלאה לתוכניות של מנהל התכנון נמצאת בעמוד התוכנית במבא"ת.
        {props.portalUrl && <> <a href={props.portalUrl} target="_blank" rel="noopener noreferrer">פתיחה במבא"ת</a></>}</p>
    </section>
  );
}

// ───────────────────────────── Digest ─────────────────────────────
const SEEN_KEY = 'planguard-digest-seen';
export function DigestView(props: { api: ApiClient; onOpenPlan: (n: string) => void; onOpenCase: (id: string) => void }) {
  const { api } = props;
  const [seen] = useState<string | null>(() => localStorage.getItem(SEEN_KEY));
  const [range, setRange] = useState<'seen' | '7' | '30'>(seen ? 'seen' : '7');
  const [d, setD] = useState<any>(null);
  useEffect(() => {
    const since = range === 'seen' && seen ? seen : new Date(Date.now() - Number(range === 'seen' ? 7 : range) * 864e5).toISOString();
    setD(null);
    api.get('/api/digest', { since }).then((x) => { setD(x); localStorage.setItem(SEEN_KEY, x.generated_at); }).catch((e) => setD({ error: e.message }));
  }, [api, range]);
  const xplan = d?.sources?.find((s: any) => s.id === 'xplan');
  return (
    <main className="view">
      <h1>תקציר</h1>
      <div className="actions" role="group" aria-label="טווח זמן" style={{ marginBottom: 12 }}>
        {seen && <button className="btn" aria-pressed={range === 'seen'} onClick={() => setRange('seen')}>מאז הביקור הקודם</button>}
        <button className="btn" aria-pressed={range === '7'} onClick={() => setRange('7')}>7 ימים</button>
        <button className="btn" aria-pressed={range === '30'} onClick={() => setRange('30')}>30 ימים</button>
      </div>
      {!d ? <div role="status">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div> : d.error ? <div className="err" role="alert">{d.error}</div> : (
        <div className="cards">
          <section className="card" aria-labelledby="dg-sum" style={{ gridColumn: '1 / -1' }}>
            <h2 id="dg-sum">מאז {fmtDateTime(d.since)}</h2>
            {d.total === 0 ? (
              <p><strong>אין תוכניות או שינויים חדשים.</strong> {xplan?.last_success_at ? <>מאגר התוכניות נבדק {fmtRelative(xplan.last_success_at)} ({fmtDateTime(xplan.last_success_at)}){xplan.last_error ? ', עם שגיאה בבדיקה האחרונה' : ', והבדיקה עברה תקין'}.</> : 'מאגר התוכניות עוד לא נבדק.'}</p>
            ) : (
              <ul className="kv-list">
                {Object.entries(d.counts).sort((a: any, b: any) => b[1] - a[1]).map(([k, n]) => <li key={k}><bdi className="num">{fmtNum(n)}</bdi> {EVENT_LABELS[k] ?? k}</li>)}
              </ul>
            )}
            <p className="evidence">מקורות: {d.sources.map((s: any) => `${s.name}: ${s.last_success_at ? `נבדק ${fmtRelative(s.last_success_at)}` : 'טרם נבדק'}${s.last_error ? ' (שגיאה אחרונה)' : ''}`).join(' · ')}
              {d.local?.active ? ` · ועדות מקומיות: ${d.local.active}, ${d.local.last_checked_at ? `נבדקו ${fmtRelative(d.local.last_checked_at)}` : 'טרם נבדקו'}` : ''}</p>
          </section>
          <section className="card" aria-labelledby="dg-hi">
            <h2 id="dg-hi">מה דורש תשומת לב</h2>
            {d.highlights.length ? (
              <ul style={{ listStyle: 'none', padding: 0 }}>
                {d.highlights.map((e: any) => (
                  <li key={e.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}>
                    <button className="btn ghost wrap" onClick={() => props.onOpenPlan(e.plan_number)}>
                      <span className={`sig ${e.significance}`}>{SIG_LABELS[e.significance]}</span> {EVENT_LABELS[e.event_type]} · {e.plan_name ?? e.plan_number}{e.is_fixture && <span className="fixture-tag">נתון בדיקה</span>}
                    </button>
                    <div className="small muted">{e.title} · {e.municipality ?? ''} · זוהה {fmtDate(e.detected_at)}</div>
                  </li>
                ))}
              </ul>
            ) : <p className="small muted">אין הפקדות, תוכניות בדרך להפקדה או שלבי התנגדות חדשים בטווח הזה.</p>}
          </section>
          <section className="card" aria-labelledby="dg-dl">
            <h2 id="dg-dl">מועדים קרובים בתיקים (14 ימים)</h2>
            {d.deadlines_soon.length ? (
              <ul style={{ listStyle: 'none', padding: 0 }}>
                {d.deadlines_soon.map((k: any) => <li key={k.id} style={{ padding: '6px 0' }}><button className="btn ghost wrap" onClick={() => props.onOpenCase(k.id)}>{k.title}</button>
                  <div className="small">אחרון להתנגדות <span className="num">{fmtDate(k.deadline)}</span> · {k.verification_state === 'verified' ? 'אומת' : 'דרוש אימות'}</div></li>)}
              </ul>
            ) : <p className="small muted">אין מועד התנגדות לפי המקור ב-14 הימים הקרובים בתיקים הפעילים.</p>}
          </section>
          <section className="card" aria-labelledby="dg-wl">
            <h2 id="dg-wl">רשימות מעקב</h2>
            {d.watchlists.length ? (
              <ul>{d.watchlists.map((w: any) => <li key={w.id}>{w.name}: <bdi className="num">{fmtNum(w.new_alerts)}</bdi> התראות חדשות{w.unread ? ` · ${fmtNum(w.unread)} שלא נקראו` : ''}</li>)}</ul>
            ) : <p className="small muted">אין רשימות מעקב. אפשר ליצור בהגדרות.</p>}
          </section>
        </div>
      )}
    </main>
  );
}

// ───────────────────────────── Declared urban renewal complexes ─────────────────────────────
export function RenewalView(props: { api: ApiClient; onOpenPlan: (n: string) => void }) {
  const { api } = props;
  const [city, setCity] = useState('');
  const [upcoming, setUpcoming] = useState(true);
  const [d, setD] = useState<any>(null);
  useEffect(() => { setD(null); api.get('/api/renewal', { city, upcoming: upcoming ? 1 : undefined }).then(setD).catch((e) => setD({ error: e.message })); }, [api, city, upcoming]);
  return (
    <main className="view">
      <h1>מתחמי התחדשות עירונית מוכרזים</h1>
      <p className="small muted">מתחם שהוכרז הוא סימן מוקדם לתוכנית פינוי-בינוי שבדרך. "צפוי" = עוד אין תוכנית מאושרת (תכנון ראשוני או סטטוטורי). אין כאן קביעה של השפעה; זו רשימה רשמית של משרד הבינוי והשיכון.</p>
      <div className="actions" style={{ marginBottom: 12 }}>
        <label className="small">יישוב{' '}
          <select value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">כל היישובים</option>
            {(d?.cities ?? []).map((c: any) => <option key={c.v} value={c.v}>{c.v} ({fmtNum(upcoming ? c.upcoming : c.n)})</option>)}
          </select>
        </label>
        <label className="small"><input type="checkbox" checked={upcoming} onChange={(e) => setUpcoming(e.target.checked)} /> רק צפויים (עוד אין תוכנית מאושרת)</label>
      </div>
      {!d ? <div className="skeleton" /> : d.error ? <div className="err" role="alert">{d.error}</div> : !d.items.length ? (
        <div className="gap-box">{d.source?.last_success_at ? 'אין מתחמים בסינון הזה.' : 'המאגר עוד לא נקרא. הוא נקרא פעם בשבוע עם הסריקה היומית.'}</div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="data">
            <thead><tr><th>מתחם</th><th>יישוב</th><th>סטטוס</th><th>יח"ד קיימות / מוצעות</th><th>הוכרז</th><th>תוכנית</th></tr></thead>
            <tbody>{d.items.map((x: any) => (
              <tr key={x.complex_no}>
                <td>{x.name ?? `מתחם ${x.complex_no}`}{x.upcoming && <span className="status-chip" style={{ marginInlineStart: 6 }}>צפוי</span>}{x.is_fixture && <span className="fixture-tag">נתון בדיקה</span>}<div className="evidence">מסלול {x.track || 'לא צוין'}</div></td>
                <td>{x.city}</td>
                <td>{x.status ?? '—'}</td>
                <td><bdi className="num">{fmtNum(x.units_existing)}</bdi> / <bdi className="num">{fmtNum(x.units_proposed)}</bdi></td>
                <td className="num">{fmtDate(x.declared_on)}</td>
                <td>{x.linked_plan ? <button className="btn ghost" onClick={() => props.onOpenPlan(x.linked_plan)}><bdi className="num ltr">{x.plan_number}</bdi></button>
                  : x.plan_number ? <bdi className="num ltr">{x.plan_number}</bdi> : <span className="muted small">אין</span>}
                  {x.plan_url && <div><a className="small tap" href={x.plan_url} target="_blank" rel="noopener noreferrer">מבא"ת</a></div>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p className="evidence">מקור: <a href={d?.source?.url ?? 'https://data.gov.il/dataset/urban_renewal'} target="_blank" rel="noopener noreferrer">משרד הבינוי והשיכון, מאגר המתחמים המוכרזים (מידע פתוח)</a>
        {d?.source?.last_success_at ? ` · נקרא ${fmtDateTime(d.source.last_success_at)}` : ''}{d?.source?.last_error ? ' · הקריאה האחרונה נכשלה, מוצגים הנתונים מהקריאה הקודמת' : ''}</p>
    </main>
  );
}
