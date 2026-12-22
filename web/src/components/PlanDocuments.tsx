import { useRef, useState } from 'react';
import type { ApiClient } from '../lib/api';
import { fmtDateTime, fmtNum } from '../lib/format';

const TYPES: Record<string, string> = { takanon: 'תקנון (הוראות התוכנית)', tasrit: 'תשריט', nispach: 'נספח', other: 'מסמך אחר' };

/**
 * Plan documents kept in the system: download without visiting the source site, and upload a PDF
 * (downloaded once from מבא"ת) so the AI analysis reads the full document.
 */
export function PlanDocuments(props: { api: ApiClient; planNumber: string; documents: any[]; onUploaded: () => void }) {
  const { api, planNumber, documents } = props;
  const [type, setType] = useState('takanon');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const stored = documents.filter((x) => x.stored);

  const upload = async (file?: File) => {
    if (!file) return;
    if (file.type && file.type !== 'application/pdf') { setMsg({ ok: false, text: 'אפשר להעלות רק קובץ PDF' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await api.uploadPdf(`/api/plans/${encodeURIComponent(planNumber)}/documents`, file, { doc_type: type, name: file.name });
      setMsg({ ok: true, text: r.analysis === 'started' ? 'הקובץ נשמר. ניתוח מלא של המסמך התחיל ויופיע למעלה תוך כדקה או שתיים.' : 'הקובץ נשמר.' });
      props.onUploaded();
    } catch (e: any) { setMsg({ ok: false, text: e?.message ?? 'ההעלאה נכשלה' }); }
    finally { setBusy(false); if (input.current) input.current.value = ''; }
  };

  return (
    <>
      {stored.length ? (
        <ul className="list">{stored.map((x) => (
          <li key={x.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => api.download(`/api/documents/${x.id}/file`, `${planNumber}-${x.doc_type}.pdf`, 'GET')}>הורדת {TYPES[x.doc_type] ?? 'מסמך'}</button>
            <span className="small muted">{x.size_bytes ? `${fmtNum(Math.round(x.size_bytes / 1024))} KB · ` : ''}הועלה {fmtDateTime(x.created_at)}</span>
          </li>
        ))}</ul>
      ) : (
        <div className="gap-box small">מסמכי התוכנית עדיין לא שמורים במערכת. אתר מבא"ת לא מאפשר הורדה אוטומטית. הדרך הקלה: לפתוח את התוכנית במבא"ת וללחוץ על הסימנייה "שליחה ל-PlanGuard" (ההתקנה בהגדרות), או להוריד את התקנון ולהעלות אותו כאן. מרגע זה הוא נשמר כאן להורדה, והניתוח נעשה על המסמך המלא.</div>
      )}
      <div className="actions" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <label className="small">סוג המסמך{' '}
          <select value={type} onChange={(e) => setType(e.target.value)} disabled={busy}>
            {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => upload(e.target.files?.[0])} />
        <button className="btn primary" onClick={() => input.current?.click()} disabled={busy}>{busy ? 'מעלה…' : 'העלאת PDF'}</button>
      </div>
      {msg && <div className={msg.ok ? 'ok-box' : 'err'} role="status">{msg.text}</div>}
    </>
  );
}
