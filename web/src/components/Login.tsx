import { useState } from 'react';
import type { Auth } from '../lib/auth';

/** A plain username maps to an internal address; Supabase Auth needs an email-shaped identifier. */
export const USERNAME_DOMAIN = 'planguard.local';
export const toLoginEmail = (v: string) => (v.includes('@') ? v.trim() : `${v.trim().toLowerCase()}@${USERNAME_DOMAIN}`);

export function Login({ auth }: { auth: Auth }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const dev = auth.mode === 'dev';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try { await auth.signInWithPassword(toLoginEmail(email), password); }
    catch (err: any) { setMsg({ kind: 'err', text: err.message }); }
    finally { setBusy(false); }
  };

  return (
    <div className="login">
      <form className="card" onSubmit={submit} aria-labelledby="login-title">
        <div className="brand" style={{ marginBottom: 12 }}><span className="brand-mark" aria-hidden="true">PG</span>PlanGuard AI</div>
        <h1 id="login-title" style={{ fontSize: 20, margin: '0 0 4px' }}>כניסה למערכת</h1>
        <p className="small muted" style={{ marginTop: 0 }}>הכניסה למשתמשים מוזמנים בלבד.</p>
        {dev ? (
          <div className="field">
            <label htmlFor="l-token">אסימון פיתוח מקומי</label>
            <input id="l-token" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <span className="small muted">מצב פיתוח: Supabase לא הוגדר. הפיקו אסימון עם <bdi className="ltr">npm run dev-token -w server</bdi></span>
          </div>
        ) : (
          <>
            <div className="field">
              <label htmlFor="l-email">שם משתמש</label>
              <input id="l-email" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="l-pw">סיסמה</label>
              <input id="l-pw" type="password" autoComplete="current-password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
          </>
        )}
        <div className="actions">
          <button className="btn primary" type="submit" disabled={busy || (!dev && !password)}>{busy ? 'מתחבר…' : 'כניסה'}</button>
          {!dev && email.includes('@') && (
            <button className="btn" type="button" disabled={busy || !email} onClick={async () => {
              setBusy(true); setMsg(null);
              try { await auth.sendMagicLink(email); setMsg({ kind: 'ok', text: 'אם הכתובת מוזמנת, נשלח אליה קישור כניסה.' }); }
              catch (err: any) { setMsg({ kind: 'err', text: err.message }); } finally { setBusy(false); }
            }}>שליחת קישור כניסה</button>
          )}
        </div>
        {msg && <p role={msg.kind === 'err' ? 'alert' : 'status'} className={msg.kind === 'err' ? 'err small' : 'small'}>{msg.text}</p>}
      </form>
    </div>
  );
}
