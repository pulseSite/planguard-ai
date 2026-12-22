import { MavatHelperCard } from './MavatReceive';
import { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/api';
import type { Auth } from '../lib/auth';
import { EVENT_LABELS, fmtDate, fmtDateTime, fmtNum, fmtRelative } from '../lib/format';
import { CASE_STATUSES, CASE_STATUS_INFO, caseStatusLabel, type CaseStatus, type CaseStatusGroup } from '../lib/caseStatus';
import { CaseStatusChip, groupOf } from './CaseStatusChip';
import { CaseObjections, PlanTimeline, openHtmlDoc } from './Extras';

// ───────────────────────────── Cases ─────────────────────────────
const GROUPS: { id: CaseStatusGroup | 'all'; label: string; empty: string }[] = [
  { id: 'active', label: 'פעילים', empty: 'אין תיקים פעילים. פותחים תיק מתוך כרטיס תוכנית ברדאר.' },
  { id: 'monitoring', label: 'במעקב', empty: 'אין תיקים במעקב בלבד.' },
  { id: 'closed', label: 'סגורים', empty: 'אין תיקים שטופלו או סומנו כלא רלוונטיים.' },
  { id: 'all', label: 'הכול', empty: 'עוד לא נפתחו תיקים. פותחים תיק מתוך כרטיס תוכנית ברדאר.' },
];
export function CasesView(props: { api: ApiClient; openCaseId: string | null; onOpenPlan: (n: string) => void; onChanged: () => void }) {
  const { api } = props;
  const [items, setItems] = useState<any[] | null>(null);
  const [open, setOpen] = useState<string | null>(props.openCaseId);
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<CaseStatusGroup | 'all'>('active');
  const [status, setStatus] = useState<string>('');
  const reload = () => api.get('/api/cases').then((r) => setItems(r.items)).catch((e) => setError(e.message));
  useEffect(() => { reload(); }, [api]);
  useEffect(() => { setOpen(props.openCaseId); }, [props.openCaseId]);

  if (open) return <CaseDetail api={api} id={open} onBack={() => { setOpen(null); reload(); props.onChanged(); }} onOpenPlan={props.onOpenPlan} onChanged={props.onChanged} />;
  const count = (g: CaseStatusGroup | 'all') => items?.filter((k) => g === 'all' || groupOf(k.status) === g).length ?? 0;
  const shown = items?.filter((k) => (group === 'all' || groupOf(k.status) === group) && (!status || k.status === status));
  const statusesInGroup = CASE_STATUSES.filter((s) => group === 'all' || CASE_STATUS_INFO[s].group === group);
  return (
    <main className="view">
      <div className="actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h1>תיקי פעולה</h1>
        <button className="btn" onClick={() => api.download('/api/calendar.ics', 'planguard-dates.ics', 'GET').catch((e) => setError(e.message))}
          title="קובץ יומן עם מועדי ההתנגדות, מועדי בעלי מקצוע ומשימות בתיקים הפתוחים">ייצוא מועדים ליומן</button>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>קובץ היומן נפתח ביומן גוגל, אאוטלוק ואייפון. מועד שלא אומת מסומן "דרוש אימות" בכותרת.</p>
      {error && <div className="err" role="alert">{error}</div>}
      {items === null && !error && <div role="status">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div>}
      {items && (
        <div className="case-filters">
          <div className="actions" role="group" aria-label="סינון לפי מצב התיק">
            {GROUPS.map((g) => (
              <button key={g.id} className="btn" aria-pressed={group === g.id} onClick={() => { setGroup(g.id); setStatus(''); }}>
                {g.label} <bdi className="num">({count(g.id)})</bdi>
              </button>
            ))}
          </div>
          {statusesInGroup.length > 1 && (
            <div className="field case-filter-status">
              <label htmlFor="c-filter-st">סטטוס</label>
              <select id="c-filter-st" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">כל הסטטוסים</option>
                {statusesInGroup.map((s) => <option key={s} value={s}>{CASE_STATUS_INFO[s].label}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      {shown?.length === 0 && <div className="card"><p>{status ? 'אין תיקים בסטטוס הזה.' : GROUPS.find((g) => g.id === group)!.empty}</p></div>}
      <div className="cards">
        {shown?.map((k) => (
          <button key={k.id} className="card item" onClick={() => setOpen(k.id)}>
            <span className="t">{k.title}</span>
            <span className="m"><bdi className="num ltr">{k.plan_number}</bdi><span>{k.municipality}</span></span>
            <span className="m"><CaseStatusChip status={k.status} /><span>{k.open_tasks} משימות פתוחות</span>{k.professional_review_due && <span>בדיקה מקצועית עד {fmtDate(k.professional_review_due)}</span>}</span>
            {k.status_changed_at && <span className="m small muted">בסטטוס הזה מאז {fmtDate(k.status_changed_at)}</span>}
          </button>
        ))}
      </div>
    </main>
  );
}

// Quick reasons for closing a case; the member can always write their own.
const QUICK_REASONS: Partial<Record<CaseStatus, string[]>> = {
  not_relevant: ['רחוק מהנכס שלי', 'לא משנה דבר שנוגע אליי', 'התוכנית בוטלה או נדחתה', 'תיק כפול'],
  handled: ['הוגשה התנגדות', 'הטיפול הסתיים אצל בעל המקצוע', 'הוחלט לא להתנגד', 'המועד חלף'],
  with_professional: ['נשלח לעורך דין', 'נשלח לשמאי', 'נשלח לאדריכל / מהנדס'],
  monitoring: ['ממתינים לשלב ההפקדה', 'לעקוב אחרי שינויים בתוכנית'],
};

function CaseStatusPanel(props: { api: ApiClient; id: string; k: any; history: any[]; onSaved: () => void }) {
  const { api, id, k } = props;
  const [next, setNext] = useState<CaseStatus | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = (s: CaseStatus) => { if (s === k.status) { setNext(null); return; } setNext(s); setReason(''); setErr(null); };
  const save = async () => {
    if (!next) return;
    setBusy(true); setErr(null);
    try { await api.patch(`/api/cases/${id}`, { status: next, status_reason: reason.trim() || undefined }); setNext(null); setReason(''); props.onSaved(); }
    catch (e: any) { setErr(e.message); }
    finally { setBusy(false); }
  };
  const groups: [CaseStatusGroup, string][] = [['active', 'בעבודה'], ['monitoring', 'מעקב'], ['closed', 'סגירה']];
  return (
    <section className="card" aria-labelledby="c-status">
      <h2 id="c-status">סטטוס</h2>
      <p>מצב נוכחי: <CaseStatusChip status={k.status} /> <span className="small muted">מאז {fmtDateTime(k.status_changed_at ?? k.updated_at)}</span></p>
      {groups.map(([g, label]) => (
        <div key={g} className="case-st-group" role="group" aria-label={label}>
          <div className="small muted">{label}</div>
          <div className="actions">
            {CASE_STATUSES.filter((s) => CASE_STATUS_INFO[s].group === g).map((s) => (
              <button key={s} className={`btn case-st-btn case-st-${g}`} aria-pressed={(next ?? k.status) === s} aria-current={k.status === s ? 'true' : undefined}
                title={CASE_STATUS_INFO[s].hint} onClick={() => pick(s)}>{k.status === s && <span aria-hidden="true">✓</span>}{CASE_STATUS_INFO[s].label}</button>
            ))}
          </div>
        </div>
      ))}
      {next && (
        <div className="case-st-confirm">
          <p className="small"><strong>{CASE_STATUS_INFO[next].label}:</strong> {CASE_STATUS_INFO[next].hint}.</p>
          {QUICK_REASONS[next] && (
            <div className="actions" role="group" aria-label="סיבות נפוצות">
              {QUICK_REASONS[next]!.map((r) => <button key={r} type="button" className="btn" aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}
            </div>
          )}
          <div className="field">
            <label htmlFor="c-st-reason">{next === 'not_relevant' || next === 'handled' ? 'למה? (מומלץ, יופיע בהיסטוריה)' : 'הערה לשינוי (לא חובה)'}</label>
            <input id="c-st-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </div>
          {err && <div className="err" role="alert">{err}</div>}
          <div className="actions">
            <button className="btn primary" onClick={save} disabled={busy}>{busy ? 'שומר…' : `העברה ל"${CASE_STATUS_INFO[next].label}"`}</button>
            <button className="btn" onClick={() => setNext(null)} disabled={busy}>ביטול</button>
          </div>
        </div>
      )}
      {(k.status === 'with_professional' || k.professional_review_due) && (
        <div className="field">
          <label htmlFor="c-due">מועד לתשובה מבעל המקצוע</label>
          <input id="c-due" type="date" value={k.professional_review_due ?? ''} onChange={async (e) => { await api.patch(`/api/cases/${id}`, { professional_review_due: e.target.value || null }); props.onSaved(); }} />
        </div>
      )}
      <details className="case-st-history">
        <summary>היסטוריית סטטוס <bdi className="num">({props.history.length})</bdi></summary>
        <ul className="timeline">
          {props.history.map((h) => (
            <li key={h.id}>
              <div className="small muted">{fmtDateTime(h.changed_at)}</div>
              <div>{h.from_status ? <>{caseStatusLabel(h.from_status)} ← </> : null}<strong>{caseStatusLabel(h.to_status)}</strong></div>
              {h.reason && <div className="small">{h.reason}</div>}
            </li>
          ))}
        </ul>
      </details>
      <p className="evidence">המערכת אינה מגישה התנגדות ואינה קובעת עילה משפטית. ההחלטה וההגשה נעשות בבדיקת בעל מקצוע מוסמך.</p>
    </section>
  );
}

function CaseDetail(props: { api: ApiClient; id: string; onBack: () => void; onOpenPlan: (n: string) => void; onChanged: () => void }) {
  const { api, id } = props;
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [task, setTask] = useState('');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState('note');
  const [tlKey, setTlKey] = useState(0);
  const [docErr, setDocErr] = useState<string | null>(null);
  const load = () => api.get(`/api/cases/${id}`).then(setD).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [id]);

  if (error) return <main className="view"><button className="btn" onClick={props.onBack}>חזרה</button><div className="err" role="alert">{error}</div></main>;
  if (!d) return <main className="view" role="status">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</main>;
  const k = d.case;
  return (
    <main className="view">
      <div className="actions" style={{ marginBottom: 12 }}>
        <button className="btn" onClick={props.onBack}>→ כל התיקים</button>
        <button className="btn" onClick={() => props.onOpenPlan(k.plan_number)}>כרטיס התוכנית</button>
        <button className="btn primary" onClick={() => openHtmlDoc(api, `/api/cases/${id}/objection-package`, setDocErr)}>חבילת התנגדות (PDF)</button>
        <button className="btn" onClick={() => api.download(`/api/cases/${id}/export`, `planguard-${k.plan_number.replace(/[^\w-]+/g, '_')}.html`)}>ייצוא דוח (HTML להדפסה ל-PDF)</button>
      </div>
      {docErr && <div className="err" role="alert">{docErr}</div>}
      <h1>{k.title}</h1>
      <p className="muted"><bdi className="num ltr">{k.plan_number}</bdi> · {k.plan_name}</p>
      <p className="small muted">חבילת ההתנגדות: מועד, לאן מגישים, רשימת תיוג לפי דף השירות הרשמי, וטיוטת קובץ נימוקים מתוך הנקודות שיש להן ראיות. אתם מגישים בעצמכם; המערכת לא מגישה.</p>
      <div className="cards">
        <CaseStatusPanel api={api} id={id} k={k} history={d.status_history ?? []} onSaved={() => { load(); props.onChanged(); }} />
        <section className="card" aria-labelledby="c-tasks">
          <h2 id="c-tasks">משימות</h2>
          <ul className="tasks">
            {d.tasks.map((t: any) => (
              <li key={t.id}><label><input type="checkbox" checked={t.done} onChange={async (e) => { await api.patch(`/api/cases/${id}/tasks/${t.id}`, { done: e.target.checked }); load(); }} /><span style={{ textDecoration: t.done ? 'line-through' : undefined }}>{t.title}</span></label></li>
            ))}
          </ul>
          <form style={{ marginTop: 12, display: 'flex', gap: 8 }} onSubmit={async (e) => { e.preventDefault(); if (!task.trim()) return; await api.post(`/api/cases/${id}/tasks`, { title: task.trim() }); setTask(''); load(); }}>
            <label className="sr-only" htmlFor="c-newtask">משימה חדשה</label>
            <input id="c-newtask" className="field" style={{ flex: 1, marginBottom: 0, border: '1px solid var(--border)', background: 'var(--bg)', borderRadius: 6, padding: '8px 10px' }} value={task} onChange={(e) => setTask(e.target.value)} placeholder="משימה חדשה" />
            <button className="btn" type="submit">הוספה</button>
          </form>
        </section>
        <CaseObjections api={api} caseId={id} items={d.objections ?? []} portalUrl={k.official_url} onChanged={() => { load(); setTlKey((n) => n + 1); }} />
        <section className="card" style={{ gridColumn: '1 / -1' }}>
          <PlanTimeline api={api} planNumber={k.plan_number} reloadKey={tlKey} />
        </section>
        <section className="card" aria-labelledby="c-notes" style={{ gridColumn: '1 / -1' }}>
          <h2 id="c-notes">הערות, שיחות ופגישות</h2>
          <form onSubmit={async (e) => { e.preventDefault(); if (!note.trim()) return; await api.post(`/api/cases/${id}/notes`, { kind, body: note }); setNote(''); load(); }}>
            <div className="field">
              <label htmlFor="c-kind">סוג</label>
              <select id="c-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="note">הערה</option><option value="call">שיחה</option><option value="meeting">פגישה</option><option value="draft_letter">טיוטת מכתב</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="c-body">תוכן</label>
              <textarea id="c-body" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <p className="evidence">תיעוד אנשי קשר: רק פרטים עסקיים פומביים, ערוצי נציגות ציבוריים או מי שנתן הסכמה מתועדת.</p>
            <button className="btn primary" type="submit">שמירה</button>
          </form>
          <ul style={{ listStyle: 'none', padding: 0 }}>
            {d.notes.map((n: any) => <li key={n.id} style={{ borderTop: '1px solid var(--border)', padding: '8px 0' }}><div className="small muted">{fmtDateTime(n.created_at)} · {({ note: 'הערה', call: 'שיחה', meeting: 'פגישה', draft_letter: 'טיוטת מכתב' } as any)[n.kind]}</div><div style={{ whiteSpace: 'pre-line' }}>{n.body}</div></li>)}
          </ul>
        </section>
      </div>
    </main>
  );
}

// ───────────────────────────── Source health ─────────────────────────────
export function SourcesView({ api }: { api: ApiClient }) {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get('/api/health/sources').then(setD).catch((e) => setError(e.message)); }, [api]);
  return (
    <main className="view">
      <h1>סטטוס מקורות</h1>
      {error && <div className="err" role="alert">{error}</div>}
      {!d && !error && <div role="status">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div>}
      {d?.items.map((s: any) => {
        const last = s.recent_runs?.[0];
        return (
          <section key={s.id} className="card" style={{ marginBottom: 16 }} aria-labelledby={`src-${s.id}`}>
            <h2 id={`src-${s.id}`}>{s.name}</h2>
            <dl className="kv">
              <dt>מצב</dt><dd>{s.last_error ? <span className="err">שגיאה אחרונה: {s.last_error}</span> : s.last_success_at ? <span>תקין</span> : <span className="muted">טרם נסרק</span>}</dd>
              <dt>הצלחה אחרונה</dt><dd>{s.last_success_at ? `${fmtDateTime(s.last_success_at)} (${fmtRelative(s.last_success_at)})` : '—'}</dd>
              <dt>ניסיון אחרון</dt><dd>{fmtDateTime(s.last_attempt_at)}</dd>
              <dt>עדכון מקור אחרון שנקלט</dt><dd className="num">{fmtDate(s.cursor_value)}</dd>
              <dt>תוכניות שמורות</dt><dd className="num">{fmtNum(s.plans_stored)}</dd>
              <dt>רישיון</dt><dd>{/CC-BY/.test(s.license ?? '') ? 'מידע פתוח, מותר לשימוש עם ציון המקור' : s.license}</dd>
              <dt>כתובת</dt><dd>{s.base_url ? <a href={s.base_url} target="_blank" rel="noopener noreferrer">פתיחת המקור</a> : '—'}</dd>
            </dl>
            <p className="small">{s.coverage_note}</p>
            <h3 className="small muted">כיסוי לפי מחוז (מה שנקלט בפועל, לא כלל התוכניות בארץ)</h3>
            <table className="data"><thead><tr><th>מחוז</th><th>תוכניות שנקלטו</th></tr></thead>
              <tbody>{(s.by_district ?? []).map((x: any) => <tr key={x.district ?? 'none'}><td>{x.district ?? 'ללא מחוז במקור'}</td><td className="num">{fmtNum(x.n)}</td></tr>)}</tbody></table>
            <h3 className="small muted" style={{ marginTop: 16 }}>ריצות אחרונות</h3>
            <div style={{ overflowX: 'auto' }}>
              <table className="data">
                <thead><tr><th>התחלה</th><th>סוג</th><th>תוצאה</th><th>נבדקו</th><th>חדשות</th><th>השתנו</th><th>ללא שינוי</th><th>אירועים</th><th>כפילויות שנמנעו</th><th>שגיאות</th></tr></thead>
                <tbody>{(s.recent_runs ?? []).map((r: any) => (
                  <tr key={r.id}><td>{fmtDateTime(r.started_at)}</td><td>{({ schedule: 'יומית', manual: 'ידנית', backfill: 'קליטה ראשונית', test: 'בדיקה' } as any)[r.trigger]}</td>
                    <td>{({ succeeded: 'הצליחה', partial: 'חלקית', failed: 'נכשלה', running: 'רצה' } as any)[r.status]}</td>
                    {['items_seen', 'items_new', 'items_changed', 'items_unchanged', 'events_created', 'duplicates_skipped', 'error_count'].map((f) => <td key={f} className="num">{fmtNum(r[f])}</td>)}</tr>
                ))}</tbody>
              </table>
            </div>
            {last?.status === 'failed' && <p className="err">הריצה האחרונה נכשלה; הנתונים המוצגים נכונים לריצה המוצלחת האחרונה.</p>}
          </section>
        );
      })}
      <section className="card">
        <h2>מקורות שטרם חוברו</h2>
        <ul className="small">
          <li>מבא"ת: מסמכי תוכנית, ישיבות והחלטות. טרם חובר; ייבדק ממשק פומבי מותר.</li>
          <li>GovMap / מפ"י: כתובות, גושים, חלקות, מבנים. טרם חובר; נדרש אישור רישוי.</li>
          <li>רשומות ופרסומי הפקדה: לאימות מועדי התנגדות. טרם חובר.</li>
          <li>אתרי ועדות מקומיות: יחוברו בהדרגה, עם מדד כיסוי לכל רשות.</li>
        </ul>
      </section>
    </main>
  );
}

// ───────────────────────────── Settings ─────────────────────────────
export function SettingsView({ api, me, auth }: { api: ApiClient; me: any; auth: Auth }) {
  const [wl, setWl] = useState<any[] | null>(null);
  const [facets, setFacets] = useState<any>(null);
  const [name, setName] = useState('');
  const [district, setDistrict] = useState('');
  const [types, setTypes] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api.get('/api/watchlists').then((r) => setWl(r.items));
  useEffect(() => { load(); api.get('/api/facets').then(setFacets); }, [api]);
  return (
    <main className="view">
      <h1>הגדרות</h1>
      <div className="cards">
        <section className="card" aria-labelledby="s-watch">
          <h2 id="s-watch">רשימות מעקב והתראות</h2>
          <ul>{wl?.map((w) => <li key={w.id}>{w.name} <span className="small muted">{describeRules(w.rules)}</span></li>)}</ul>
          <form onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await api.post('/api/watchlists', { name: name.trim(), rules: { ...(district ? { districts: [district] } : {}), ...(types.length ? { event_types: types } : {}) } });
            setName(''); setDistrict(''); setTypes([]); setMsg('רשימת המעקב נשמרה. התראות ייווצרו מאירועים חדשים בסריקות הבאות.'); load();
          }}>
            <div className="field"><label htmlFor="w-name">שם</label><input id="w-name" value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div className="field"><label htmlFor="w-d">מחוז</label>
              <select id="w-d" value={district} onChange={(e) => setDistrict(e.target.value)}><option value="">כל המחוזות</option>{facets?.districts.map((d: any) => <option key={d.v}>{d.v}</option>)}</select></div>
            <fieldset className="field" style={{ border: 0, padding: 0 }}>
              <legend className="small muted">סוגי אירועים (ריק = הכל)</legend>
              {Object.entries(EVENT_LABELS).filter(([k]) => k !== 'document_new').map(([k, v]) => (
                <label key={k} style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={types.includes(k)} onChange={(e) => setTypes((t) => e.target.checked ? [...t, k] : t.filter((x) => x !== k))} />{v}</label>
              ))}
            </fieldset>
            <button className="btn primary" type="submit">שמירת רשימת מעקב</button>
            {msg && <p role="status" className="small">{msg}</p>}
          </form>
        </section>
        <MavatHelperCard />
        <section className="card" aria-labelledby="s-scan">
          <h2 id="s-scan">סריקה</h2>
          <p>סריקה יומית מתוזמנת ל-06:30 שעון ישראל, ורצה בשרת גם כשהאתר סגור. שינוי שעה נעשה בהגדרות המתזמן בשרת.</p>
        </section>
        <section className="card" aria-labelledby="s-users">
          <h2 id="s-users">משתמשים והרשאות</h2>
          <p>מחובר/ת כ: <bdi>{me.user.email ?? me.user.id}</bdi></p>
          <p className="small">הכניסה בהזמנה בלבד, ללא הרשמה ציבורית. הזמנה והסרה של משתמש נעשות על ידי מנהל המערכת (Supabase → Invite user, ואז שיוך לסביבת העבודה).</p>
          <button className="btn" onClick={() => auth.signOut()}>יציאה</button>
        </section>
      </div>
    </main>
  );
}

function describeRules(r: any): string {
  const parts: string[] = [];
  if (r.districts?.length) parts.push(`מחוז: ${r.districts.join(', ')}`);
  if (r.event_types?.length) parts.push(r.event_types.map((t: string) => EVENT_LABELS[t]).join(', '));
  if (r.min_significance) parts.push(`דחיפות מינימלית: ${({ high: 'גבוהה', medium: 'בינונית', low: 'נמוכה' } as any)[r.min_significance]}`);
  return parts.length ? `(${parts.join(' · ')})` : '(כל האירועים)';
}
