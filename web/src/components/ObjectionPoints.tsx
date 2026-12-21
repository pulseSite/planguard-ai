import { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/api';
import { fmtDateTime } from '../lib/format';
import { LegalChecks } from './LegalChecks';

const STRENGTH_ORDER: Record<string, number> = { 'גבוהה': 0, 'בינונית': 1, 'נמוכה': 2 };

/**
 * AI draft of possible objection points for one plan. Always labelled as a draft for professional review;
 * every point links back to the evidence (field / layer + source) it relies on.
 */
export function ObjectionPoints(props: { api: ApiClient; planNumber: string }) {
  const { api, planNumber } = props;
  const [d, setD] = useState<any>(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const path = `/api/plans/${encodeURIComponent(planNumber)}/analysis`;

  useEffect(() => {
    setD(null); setErr(null);
    api.get(path).then(setD).catch(() => setD({ error: true }));
  }, [api, path]);

  const run = async () => {
    setRunning(true); setErr(null);
    try { await api.post(path); setD(await api.get(path)); }
    catch (e: any) { setErr(e?.message ?? 'הניתוח נכשל'); }
    finally { setRunning(false); }
  };

  const ev = new Map<string, any>((d?.evidence ?? []).map((e: any) => [e.id, e]));
  const a = d?.analysis;
  const result = a?.status === 'succeeded' ? a.result : null;
  const points = result ? [...result.points].sort((x: any, y: any) => (STRENGTH_ORDER[x.strength] ?? 3) - (STRENGTH_ORDER[y.strength] ?? 3)) : [];

  return (
    <>
    <section aria-labelledby="pp-ai">
      <h3 id="pp-ai">נקודות אפשריות להתנגדות <span className="status-chip">טיוטת AI</span></h3>
      {!d ? <div className="skeleton" /> : d.error ? <div className="gap-box">לא ניתן לטעון את ניתוח ה-AI כרגע.</div> : (
        <>
          <div className="verify">טיוטה שנוצרה אוטומטית מנתוני מאגר התוכניות של מנהל התכנון בלבד, בלי התקנון וההוראות. זו אינה חוות דעת משפטית או תכנונית. יש לאמת כל נקודה מול מסמכי התוכנית הרשמיים לפני הגשה.</div>
          {!d.enabled && <div className="gap-box">ניתוח AI עדיין לא הופעל בשרת (חסר מפתח החיבור למודל).</div>}
          {d.enabled && !a && <div className="gap-box">התוכנית עדיין לא נותחה. הניתוח רץ אוטומטית לפי סדר מועדי ההתנגדות, או שאפשר להריץ אותו עכשיו.</div>}
          {a && a.status !== 'succeeded' && <div className="gap-box">הניתוח האחרון לא הצליח ({fmtDateTime(a.created_at)}).</div>}
          {result && (
            <>
              <p style={{ marginTop: 8 }}>{result.summary}</p>
              {!points.length && <div className="gap-box">לא נמצאו בנתונים הקיימים נקודות שאפשר לבסס עליהן התנגדות. אין להסיק מכך שאין כאלה: חסרים התקנון וההוראות.</div>}
              <ol className="list" style={{ paddingInlineStart: 18 }}>
                {points.map((pt: any, i: number) => (
                  <li key={i} style={{ marginBottom: 12 }}>
                    <strong>{pt.title}</strong> <span className="small muted">· {pt.category} · ביסוס בנתונים: {pt.strength}</span>
                    <div>{pt.concern}</div>
                    <div className="small"><span className="muted">מי עשוי להיות מושפע: </span>{pt.who_may_be_affected}</div>
                    <div className="small"><span className="muted">לבדוק לפני הגשה: </span>{pt.what_to_verify}</div>
                    <details className="small">
                      <summary>על מה זה מבוסס ({pt.evidence_refs.length})</summary>
                      <ul>{pt.evidence_refs.map((r: string) => {
                        const e = ev.get(r);
                        if (e && r.startsWith('PREC:')) return <li key={r} className="evidence">{e.label} · {e.value?.['ערכאה']}{e.value?.['תאריך החלטה'] ? ` · ${e.value['תאריך החלטה']}` : ''} · {e.value?.['תוצאה']} · <strong>{e.value?.['אימות']}</strong> · <a href={e.source} target="_blank" rel="noopener noreferrer">מקור ההחלטה</a></li>;
                        return <li key={r} className="evidence">{e ? <>{e.label}: {typeof e.value === 'object' ? Object.entries(e.value).filter(([, v]) => v != null).map(([k, v]) => `${k} ${v}`).join(' · ') : String(e.value).slice(0, 300)} · מקור: {e.source}</> : <>{r} (הנתון השתנה מאז הניתוח)</>}</li>;
                      })}</ul>
                    </details>
                  </li>
                ))}
              </ol>
              {!!result.gaps?.length && (
                <div className="gap-box"><strong>פערים במידע:</strong><ul>{result.gaps.map((g: string, i: number) => <li key={i}>{g}</li>)}</ul></div>
              )}
              <p className="evidence">נוצר {fmtDateTime(a.created_at)} · מודל {a.served_model ?? a.model}{d.stale ? ' · נתוני התוכנית התעדכנו מאז, הניתוח יתעדכן' : ''}</p>
            </>
          )}
          {d.enabled && (
            <div className="actions" style={{ marginTop: 8 }}>
              <button className="btn" onClick={run} disabled={running}>{running ? 'מנתח… (עד דקה)' : a ? 'נתח מחדש' : 'נתח עכשיו'}</button>
              <span className="small muted">הוצאה החודש: ${Number(d.budget.spent_usd).toFixed(2)} מתוך ${d.budget.monthly_usd}</span>
            </div>
          )}
          {err && <div className="err" role="alert">{err}</div>}
        </>
      )}
    </section>
    {d && !d.error && <LegalChecks legal={d.legal} aiFindings={result?.legal_findings ?? []} evidence={ev} />}
    </>
  );
}
