import { refFallback } from '../lib/format';
import type { ReactNode } from 'react';
/**
 * "בדיקה מול החוק": the plan read against provisions of planning law that its own data shows may apply.
 * Automatic results work without the model; the AI draft's legal findings (if any) follow, each citing the
 * provision and the plan evidence. Never a finding that the plan complies or breaches the law.
 */

const STATUS_CLS: Record<string, string> = { possible_gap: 'legal-gap', verify: 'legal-verify', info: 'legal-info' };

// Plan dates carry source field names in their stored label; show them in Hebrew.
const DATE_LABELS: Record<string, string> = {
  received: 'קבלת תוכנית', threshold: 'עמידה בתנאי סף', deposit_discussion: 'דיון בהפקדה', newspaper_publication: 'פרסום בעיתונים',
  gazette_publication: 'פרסום ברשומות', objection_deadline: 'אחרון להתנגדויות', last_deposit: 'הפקדה אחרונה',
  approval_discussion: 'דיון באישור', last_update: 'עדכון אחרון במקור',
};

function evidenceText(e: any): string {
  if (!e) return '';
  if (e.id?.startsWith('D:')) return `תאריך ${DATE_LABELS[e.id.slice(2)] ?? ''}: ${String(e.value ?? '').split('-').reverse().join('.')}`;
  const v = typeof e.value === 'object' && e.value ? Object.entries(e.value).filter(([, x]) => x != null).map(([k, x]) => `${k} ${x}`).join(' · ') : String(e.value ?? '');
  return `${e.label}${v ? `: ${v.slice(0, 200)}` : ''}`;
}

export function LegalChecks(props: { legal: any; aiFindings: any[]; evidence: Map<string, any> }) {
  const { legal, aiFindings, evidence } = props;
  const results: any[] = legal?.results ?? [];
  const gaps = results.filter((r) => r.status === 'possible_gap').length;
  const main = results.filter((r) => r.status !== 'info');
  const info = results.filter((r) => r.status === 'info');
  const refList = (refs: string[]) => (
    <ul>{refs.map((r) => {
      const e = evidence.get(r.split('#')[0]!);
      return <li key={r} className="evidence">{e ? <>{evidenceText(e)} · מקור: {e.source?.startsWith('https://') ? <a href={e.source} target="_blank" rel="noopener noreferrer">נוסח ההוראה</a> : e.source}</> : <>{r.startsWith('DOC:') ? `מסמך התוכנית, ${r.split('#')[1]?.replace('p', 'עמ\' ') ?? ''}` : refFallback(r)}</>}</li>;
    })}</ul>
  );

  return (
    <section aria-labelledby="pp-law">
      <h3 id="pp-law">בדיקה מול חוק התכנון והבנייה {gaps > 0 && <span className="status-chip">{gaps === 1 ? 'פער אפשרי אחד' : `${gaps} פערים אפשריים`}</span>}</h3>
      {!legal ? <div className="gap-box">לא ניתן לטעון את הבדיקה מול החוק כרגע.</div> : (
        <>
          <div className="verify">{legal.disclaimer}</div>
          {!results.length && <div className="gap-box">בנתוני התוכנית לא נמצאו סימנים להוראות החוק שנבדקות אוטומטית. אין להסיק מכך שהתוכנית תקינה: כדאי להעלות את התקנון ולהריץ ניתוח.</div>}
          {!!results.length && !main.length && <div className="gap-box">לא נמצאו בנתונים פערים אפשריים או נושאים לאימות. למטה זכויות ומועדים שכדאי להכיר.</div>}
          <ul className="list legal-list">{main.map((r) => <Item key={r.slug} r={r} refList={refList} />)}</ul>
          {!!info.length && (
            <details className="legal-info-group">
              <summary>זכויות ומועדים לידיעה ({info.length})</summary>
              <ul className="list legal-list">{info.map((r) => <Item key={r.slug} r={r} refList={refList} />)}</ul>
            </details>
          )}
          {!!aiFindings.length && (
            <>
              <h4>קריאת הטיוטה מול החוק <span className="status-chip">טיוטת AI</span></h4>
              <ol className="list" style={{ paddingInlineStart: 18 }}>
                {aiFindings.map((f: any, i: number) => (
                  <li key={i} style={{ marginBottom: 10 }} className={`legal-item ${f.status === 'פער אפשרי' ? 'legal-gap' : 'legal-verify'}`}>
                    <div><span className="legal-status">{f.status}</span> <strong>{f.title}</strong></div>
                    <div>{f.finding}</div>
                    <div><span className="muted small">המלצה: </span>{f.recommendation}</div>
                    <details className="small"><summary>על מה זה מבוסס ({f.law_refs.length + f.evidence_refs.length})</summary>{refList([...f.law_refs, ...f.evidence_refs])}</details>
                  </li>
                ))}
              </ol>
            </>
          )}
          <p className="evidence">נבדק מול הנתונים הנוכחיים של התוכנית במאגר התוכניות של מנהל התכנון. נוסחי החוק נקראו ב־21–22.12.2026.</p>
        </>
      )}
    </section>
  );
}

function Item(props: { r: any; refList: (refs: string[]) => ReactNode }) {
  const { r, refList } = props;
  return (
    <li className={`legal-item ${STATUS_CLS[r.status] ?? ''}`}>
      <div><span className="legal-status">{r.status_he}</span> <strong>{r.title}</strong> <span className="small muted">· {r.section}</span></div>
      <div><span className="muted small">מה נמצא בתוכנית: </span>{r.finding_he}</div>
      <div><span className="muted small">המלצה: </span>{r.recommendation_he}</div>
      <details className="small">
        <summary>מה החוק קובע ועל מה זה מבוסס</summary>
        <p>{r.requirement_he}</p>
        <p className="evidence">מקור: <a href={r.source_url} target="_blank" rel="noopener noreferrer">{r.law}, {r.section}</a> · {r.verification_he}</p>
        {refList(r.evidence_refs)}
      </details>
    </li>
  );
}
