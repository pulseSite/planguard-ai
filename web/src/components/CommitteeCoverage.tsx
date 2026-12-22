import { useEffect, useMemo, useState } from 'react';
import type { ApiClient } from '../lib/api';
import { fmtDateTime, fmtNum } from '../lib/format';

type Row = { id: string; name: string; district: string; xplan_plans: number; platform: string; platform_note: string | null;
  site_url: string | null; last_checked_at: string | null; last_status: string | null; sites: number; notices_30d: number; captured_at: string; source_url: string };

/** What we know about one committee's own notices, in plain Hebrew. */
export function coverageState(r: Pick<Row, 'platform' | 'sites' | 'last_status' | 'platform_note'>): { key: 'read' | 'pending' | 'closed' | 'own' | 'unknown'; label: string; hint: string } {
  if (r.platform === 'bartech') return { key: 'closed', label: 'סגור לסריקה', hint: r.platform_note ?? 'האתר דורש בדיקת "אני לא רובוט", ולכן לא נקרא אוטומטית.' };
  if (r.sites > 0) {
    if (r.last_status === 'blocked' || r.last_status === 'error') return { key: 'pending', label: 'נקרא, הבדיקה האחרונה נכשלה', hint: 'ננסה שוב בבדיקה הבאה.' };
    return { key: 'read', label: 'נקרא', hint: 'פרסומי הוועדה נבדקים כל בוקר.' };
  }
  if (r.platform === 'complot') return { key: 'pending', label: 'עוד לא אותר בסריקה', hint: 'הוועדה במערכת שאנחנו קוראים (קומפלוט), אבל עוד לא מצאנו את המספר שלה. הסריקה עוברת על כל המספרים.' };
  if (r.platform === 'own') return { key: 'own', label: 'מערכת משלה', hint: r.platform_note ?? 'לעירייה מערכת פרסומים משלה, שעוד אין לה קורא.' };
  return { key: 'unknown', label: 'עוד לא נבדק', hint: 'עוד לא בדקנו באיזו מערכת הוועדה מפרסמת.' };
}

/**
 * Every planning committee in the country and whether we read its own notices (הקלה, שימוש חורג, deposits).
 * Plans themselves come from the national database for every committee; this screen is about the committees' own notices.
 */
export function CommitteeCoverage({ api }: { api: ApiClient }) {
  const [d, setD] = useState<{ items: Row[]; unlinked: any[] } | null | 'error'>(null);
  const [onlyGaps, setOnlyGaps] = useState(false);
  useEffect(() => { api.get('/api/coverage/committees').then(setD).catch(() => setD('error')); }, [api]);
  const rows = useMemo(() => (d && d !== 'error' ? d.items.map((r) => ({ ...r, state: coverageState(r) })) : []), [d]);
  if (!d) return <div className="skeleton" />;
  if (d === 'error') return <div className="err" role="alert">לא ניתן לטעון את רשימת הוועדות כרגע.</div>;
  if (!rows.length) return <div className="gap-box">רשימת הוועדות עוד לא נטענה מהמאגר הארצי. היא נטענת אוטומטית אחרי עלייה של השרת.</div>;
  const count = (k: string) => rows.filter((r) => r.state.key === k).length;
  const shown = onlyGaps ? rows.filter((r) => r.state.key !== 'read') : rows;
  const districts = [...new Set(shown.map((r) => r.district))];
  return (
    <>
      <p className="small">כל התוכניות של כל {fmtNum(rows.length)} הוועדות נקלטות כבר מהמאגר הארצי של מינהל התכנון. כאן רואים את מה שכל ועדה מפרסמת באתר שלה (הקלות, שימוש חורג, הפקדות): האם אנחנו קוראים אותו, ומה חסר.</p>
      <p className="small"><strong>{count('read')}</strong> נקראות · <strong>{count('pending')}</strong> במערכת שאנחנו קוראים, עוד לא אותרו או נכשלו · <strong>{count('closed')}</strong> סגורות לסריקה · <strong>{count('own') + count('unknown')}</strong> עוד לא נבדקו או עם מערכת משלהן</p>
      <label className="small"><input type="checkbox" checked={onlyGaps} onChange={(e) => setOnlyGaps(e.target.checked)} /> רק ועדות שלא נקראות</label>
      {districts.map((dist) => (
        <section key={dist} aria-label={`מחוז ${dist}`}>
          <h3 className="small muted" style={{ marginTop: 16 }}>מחוז {dist}</h3>
          <table className="data">
            <thead><tr><th>ועדה</th><th>מצב</th><th>בדיקה אחרונה</th><th>פרסומים ב-30 יום</th><th>תוכניות במאגר הארצי</th></tr></thead>
            <tbody>{shown.filter((r) => r.district === dist).map((r) => (
              <tr key={r.id}>
                <td>{r.site_url ? <a href={r.site_url} target="_blank" rel="noopener noreferrer">{r.name}</a> : r.name}</td>
                <td><span className={`status-chip cov-${r.state.key}`}>{r.state.label}</span><div className="small muted">{r.state.hint}</div></td>
                <td>{r.last_checked_at ? fmtDateTime(r.last_checked_at) : <span className="muted small">לא נבדק</span>}</td>
                <td>{r.sites > 0 ? fmtNum(r.notices_30d) : <span className="muted small">אין נתון</span>}</td>
                <td>{fmtNum(r.xplan_plans)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      ))}
      {d.unlinked.length > 0 && (
        <section aria-labelledby="cov-unlinked">
          <h3 id="cov-unlinked" className="small muted" style={{ marginTop: 16 }}>ועדות שנמצאו בסריקה ועוד לא שויכו לשם</h3>
          <ul className="small">{d.unlinked.map((u: any) => <li key={u.id}>ועדה מספר {u.site_id} במערכת קומפלוט ({u.folder ?? 'ללא שם'}) · {fmtNum(u.notices_30d)} פרסומים ב-30 יום · נבדק {fmtDateTime(u.last_checked_at)}</li>)}</ul>
        </section>
      )}
      <p className="evidence">מקור רשימת הוועדות: מאגר התוכניות של מינהל התכנון (מרחבי תכנון) · נקלט {fmtDateTime(rows[0]?.captured_at)}. מערכת הפרסום של כל ועדה נבדקה באתר שלה; ועדה שלא נבדקה מסומנת "עוד לא נבדק".</p>
    </>
  );
}
