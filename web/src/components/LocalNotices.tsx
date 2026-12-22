import { useEffect, useState } from 'react';
import { lawShort } from './LawFilter';
import type { ApiClient } from '../lib/api';
import { fmtDate, fmtDateTime } from '../lib/format';
import { CommitteeCoverage } from './CommitteeCoverage';

/**
 * Notices published by local planning committees on their own sites (הקלה, שימוש חורג, plan deposits).
 * These are not in the national plans database. Shown only while a typical objection window may still be open;
 * the exact deadline is in the official notice (PDF) and stays "דרוש אימות".
 */
export function LocalNotices(props: { api: ApiClient; law: string; onLaw: (v: string) => void; onOpenPlan: (n: string) => void }) {
  const { api, law } = props;
  const [d, setD] = useState<any>(null);
  const [committee, setCommittee] = useState('');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [refresh, setRefresh] = useState<string | null>(null);
  const [tab, setTab] = useState<'notices' | 'coverage'>('notices');
  const askRefresh = async () => {
    setRefresh('שולח…');
    try {
      const r = await api.post('/api/local-notices/refresh');
      setRefresh(r.already ? 'בדיקה כבר התבקשה או רצה בחצי השעה האחרונה. הפרסומים יתעדכנו כאן בסיומה.' : 'הבקשה נשלחה. הבדיקה תתחיל תוך רבע שעה ותימשך כמה דקות, ואז הפרסומים יתעדכנו כאן.');
    } catch (e: any) { setRefresh(e.message); }
  };

  useEffect(() => {
    setD(null);
    const t = setTimeout(() => api.get('/api/local-notices', { committee, kind, q, law: law || undefined }).then(setD).catch(() => setD({ error: true })), 250);
    return () => clearTimeout(t);
  }, [api, committee, kind, q, law]);

  return (
    <div className="view" style={{ padding: 16, overflow: 'auto' }}>
      <h2>פרסומי ועדות מקומיות</h2>
      <p className="small muted">הקלות, שימוש חורג והפקדות שהוועדות המקומיות מפרסמות באתרי ההנדסה שלהן. אלה לא מופיעים במאגר התוכניות הארצי. מוצגים רק פרסומים מהשבועות האחרונים, שייתכן שעדיין אפשר להתנגד להם. המועד המדויק כתוב בהודעה הרשמית (דרוש אימות).</p>
      <div className="actions" role="tablist" aria-label="תצוגה" style={{ margin: '8px 0' }}>
        <button className="btn" role="tab" aria-selected={tab === 'notices'} onClick={() => setTab('notices')}>פרסומים</button>
        <button className="btn" role="tab" aria-selected={tab === 'coverage'} onClick={() => setTab('coverage')}>כיסוי: כל הוועדות בארץ</button>
      </div>
      {tab === 'coverage' ? <CommitteeCoverage api={api} /> : <>
      <div className="filters" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
        <label className="small">ועדה{' '}
          <select value={committee} onChange={(e) => setCommittee(e.target.value)}>
            <option value="">כל הוועדות</option>
            {(d?.committees ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="small">סוג{' '}
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">הכול</option><option value="request">בקשות (הקלה, שימוש חורג)</option><option value="plan">תוכניות</option>
          </select>
        </label>
        <label className="small">סעיף בחוק{' '}
          <select value={law} onChange={(e) => props.onLaw(e.target.value)}>
            <option value="">כל הסעיפים</option><option value="s149">149 ו־151: הקלות ושימוש חורג</option><option value="s188">188–196: הפקעה</option><option value="s122">122: חלוקה ללא הסכמה</option>
          </select>
        </label>
        <input className="search" placeholder="חיפוש לפי מספר או תיאור" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש בפרסומים" />
        <button className="btn" onClick={askRefresh} disabled={refresh === 'שולח…'}>בדיקה עכשיו באתרי הוועדות</button>
      </div>
      {refresh && <p className="small" role="status">{refresh}</p>}
      {!d ? <div className="skeleton" /> : d.error ? <div className="err" role="alert">לא ניתן לטעון את הפרסומים כרגע.</div> : (
        <>
          {!d.items.length && <div className="gap-box">אין פרסומים בטווח הזמן הזה {d.coverage?.last_checked_at ? '' : '(אתרי הוועדות עוד לא נבדקו. הבדיקה רצה כל בוקר, ואפשר לבקש בדיקה עכשיו)'}.</div>}
          {!!d.items.length && (
            <table className="data">
              <thead><tr><th>ועדה</th><th>מספר</th><th>תאריך פרסום</th><th>סוג</th><th>תיאור</th><th>הודעה רשמית</th></tr></thead>
              <tbody>{d.items.map((n: any) => (
                <tr key={n.id}>
                  <td>{n.committee}</td>
                  <td>{n.plan_number ? <button className="btn ghost" onClick={() => props.onOpenPlan(n.plan_number)}><bdi className="num ltr">{n.entity_number}</bdi></button> : <bdi className="num ltr">{n.entity_number}</bdi>}<div className="small muted">{n.kind === 'plan' ? 'תוכנית' : 'בקשה להיתר'}</div></td>
                  <td>{fmtDate(n.publication_date)}</td>
                  <td>{n.doc_type}{!!n.law?.length && <div className="small muted">לבדיקה לפי סעיף {n.law.map(lawShort).join(', ')}</div>}</td>
                  <td>{n.description}</td>
                  <td>{n.pdf_url ? <a className="btn" href={n.pdf_url} target="_blank" rel="noopener noreferrer">פתיחת ההודעה (PDF)</a> : <span className="muted small">אין קישור</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          <p className="evidence">מקור: אתרי ההנדסה של הוועדות המקומיות (מערכת קומפלוט) · ועדות שנסרקות: {d.coverage?.active ?? 0}{d.coverage?.blocked ? ` · ${d.coverage.blocked} חסומות זמנית` : ''} · נבדק לאחרונה {fmtDateTime(d.coverage?.last_checked_at)}</p>
          <p className="evidence">עוד לא נסרקים: ועדות במערכת "ברטק" (מוגנות בבדיקת "אני לא רובוט", ולכן לא נסרקות אוטומטית) ועיריות עם מערכת משלהן.</p>
        </>
      )}
      </>}
    </div>
  );
}
