import { useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../lib/api';
import helperSource from '../lib/mavat-helper.js?raw';

export const MAVAT_ORIGIN = 'https://mavat.iplan.gov.il';
const MAX_FILES = 8;
const MAX_BYTES = 30 * 1024 * 1024;
const TYPES = new Set(['takanon', 'tasrit', 'nispach']);
const TYPE_LABEL: Record<string, string> = { takanon: 'תקנון', tasrit: 'תשריט', nispach: 'נספח' };

/** The bookmark ("javascript:" link) the member drags to the bookmarks bar, built for this site's address. */
export function mavatBookmarklet(appUrl: string): string {
  const code = helperSource.replaceAll('__APP_URL__', appUrl.replace(/'/g, ''));
  return `javascript:${encodeURIComponent(code)}`;
}

interface Incoming { planNumber: string; pageUrl: string; files: { name: string; type: string; bytes: ArrayBuffer }[] }

/** Checks what the מבא"ת page sent: data only, never instructions. Returns null when it is not acceptable. */
export function checkIncoming(d: any): Incoming | null {
  if (!d || d.type !== 'planguard-docs' || typeof d.planNumber !== 'string' || !Array.isArray(d.files)) return null;
  const planNumber = d.planNumber.trim();
  if (!/^[0-9A-Za-z\u0590-\u05FF\-\/. ]{1,40}$/.test(planNumber)) return null;
  const pageUrl = typeof d.pageUrl === 'string' && d.pageUrl.startsWith(`${MAVAT_ORIGIN}/`) ? d.pageUrl : MAVAT_ORIGIN;
  const files = d.files.slice(0, MAX_FILES).filter((f: any) => f && f.bytes instanceof ArrayBuffer && f.bytes.byteLength > 5
    && f.bytes.byteLength <= MAX_BYTES && TYPES.has(f.type) && typeof f.name === 'string'
    && new TextDecoder().decode(new Uint8Array(f.bytes.slice(0, 5))) === '%PDF-')
    .map((f: any) => ({ name: f.name.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 150), type: f.type, bytes: f.bytes }));
  return files.length ? { planNumber, pageUrl, files } : null;
}

/**
 * The window the מבא"ת helper opens (address ends with #mavat-receive). It accepts files only from the
 * מבא"ת site and only from the window that opened it, stores them on the plan card without an AI run,
 * and offers "נתח" for the member to press when the plan interests them.
 */
export function MavatReceive({ api, onOpenPlan }: { api: ApiClient; onOpenPlan: (planNumber: string) => void }) {
  const [state, setState] = useState<'waiting' | 'uploading' | 'done' | 'error'>('waiting');
  const [plan, setPlan] = useState<string | null>(null);
  const [rows, setRows] = useState<{ name: string; type: string; ok: boolean; msg?: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ai, setAi] = useState<string | null>(null);
  const got = useRef(false);

  useEffect(() => {
    const onMsg = async (e: MessageEvent) => {
      if (e.origin !== MAVAT_ORIGIN || !window.opener || e.source !== window.opener) return;
      const inc = checkIncoming(e.data);
      if (!inc) return;
      (e.source as Window).postMessage({ type: 'planguard-ack' }, MAVAT_ORIGIN);
      if (got.current) return;
      got.current = true;
      setPlan(inc.planNumber); setState('uploading');
      const out: typeof rows = [];
      for (const f of inc.files) {
        try {
          await api.uploadPdf(`/api/plans/${encodeURIComponent(inc.planNumber)}/documents`,
            new File([f.bytes], f.name, { type: 'application/pdf' }), { doc_type: f.type, name: f.name, analyze: '0' });
          out.push({ name: f.name, type: f.type, ok: true });
        } catch (x: any) {
          out.push({ name: f.name, type: f.type, ok: false, msg: x?.message });
          if (x?.status === 404) { setErr('התוכנית הזו לא נמצאת במערכת (רק תוכניות שאפשר להתנגד להן נשמרות כאן).'); break; }
        }
        setRows([...out]);
      }
      setState('done');
    };
    addEventListener('message', onMsg);
    return () => removeEventListener('message', onMsg);
  }, [api]);

  const analyze = async () => {
    if (!plan) return;
    setAi('מנתח…');
    try { await api.post(`/api/plans/${encodeURIComponent(plan)}/analysis`); setAi('הניתוח הסתיים. פתחו את כרטיס התוכנית לראות את הנקודות.'); }
    catch (x: any) { setAi(x?.message ?? 'הניתוח נכשל'); }
  };

  return (
    <main className="view">
      <h1>קבלת מסמכים ממבא"ת</h1>
      <section className="card" aria-live="polite">
        {state === 'waiting' && <p>מחכה למסמכים מדף התוכנית באתר מבא"ת. אפשר להשאיר את החלון הזה פתוח.</p>}
        {plan && <p>תוכנית <bdi>{plan}</bdi></p>}
        {rows.length > 0 && (
          <ul className="list">{rows.map((r, i) => (
            <li key={i}>{r.ok ? '✓' : '✗'} {TYPE_LABEL[r.type] ?? 'מסמך'}: <bdi>{r.name}</bdi>{r.msg ? <span className="small muted"> · {r.msg}</span> : null}</li>
          ))}</ul>
        )}
        {state === 'uploading' && <p role="status">שומר את המסמכים בכרטיס התוכנית…</p>}
        {err && <div className="err" role="alert">{err}</div>}
        {state === 'done' && plan && !err && (
          <>
            <p className="small">המסמכים נשמרו בכרטיס התוכנית ואפשר להוריד אותם משם. ניתוח AI לא הופעל אוטומטית.</p>
            <div className="actions" style={{ flexWrap: 'wrap' }}>
              <button className="btn primary" onClick={() => onOpenPlan(plan)}>פתיחת כרטיס התוכנית</button>
              <button className="btn" onClick={analyze} disabled={ai === 'מנתח…'}>נתח עכשיו (כ-8 סנט)</button>
            </div>
            {ai && <p role="status" className="small">{ai}</p>}
          </>
        )}
      </section>
    </main>
  );
}

/** Settings card: how to install the מבא"ת button. The href is set outside React, which refuses javascript: links. */
export function MavatHelperCard() {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => { link.current?.setAttribute('href', mavatBookmarklet(`${location.origin}/`)); }, []);
  return (
    <section className="card" aria-labelledby="s-mavat">
      <h2 id="s-mavat">כפתור "שליחה ל-PlanGuard" באתר מבא"ת</h2>
      <p>אתר מבא"ת לא מאפשר הורדה אוטומטית של מסמכים, אבל כפתור בסרגל הסימניות מעביר אותם בלחיצה אחת מהדף שפתחתם.</p>
      <ol className="small">
        <li>גררו את הכפתור הזה לסרגל הסימניות בדפדפן (במחשב): <a ref={link} className="btn" onClick={(e) => e.preventDefault()}>שליחה ל-PlanGuard</a></li>
        <li>פתחו את דף התוכנית במבא"ת (מכרטיס התוכנית: "פתיחה במבא"ת"). אם מופיעה בדיקת "אני לא רובוט", השלימו אותה.</li>
        <li>לחצו על הסימנייה. התקנון, התשריט והנספחים המחייבים יועברו לכרטיס התוכנית, מסמך כל כמה שניות. טפסים ומסמכים מנהליים לא מועברים.</li>
        <li>ניתוח AI לא רץ לבד: לוחצים "נתח" רק בתוכניות שמעניינות אתכם.</li>
      </ol>
    </section>
  );
}
