import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AuthState { status: 'loading' | 'signed_out' | 'signed_in'; email?: string }

export interface Auth {
  getToken(): Promise<string | null>;
  onChange(cb: (s: AuthState) => void): () => void;
  signInWithPassword(email: string, password: string): Promise<void>;
  sendMagicLink(email: string): Promise<void>;
  signOut(): Promise<void>;
  mode: 'supabase' | 'dev';
}

/**
 * Supabase Auth (invite-only: magic links never create users). When no Supabase
 * project is configured, a local development token can be supplied instead.
 */
export function createAuth(opts: { supabaseUrl?: string; supabaseAnonKey?: string; devToken?: string }): Auth {
  if (opts.supabaseUrl && opts.supabaseAnonKey) {
    const sb: SupabaseClient = createClient(opts.supabaseUrl, opts.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'planguard-auth' },
    });
    return {
      mode: 'supabase',
      async getToken() { return (await sb.auth.getSession()).data.session?.access_token ?? null; },
      onChange(cb) {
        sb.auth.getSession().then(({ data }) => cb(data.session ? { status: 'signed_in', email: data.session.user.email } : { status: 'signed_out' }));
        const { data } = sb.auth.onAuthStateChange((_e, s) => cb(s ? { status: 'signed_in', email: s.user.email } : { status: 'signed_out' }));
        return () => data.subscription.unsubscribe();
      },
      async signInWithPassword(email, password) {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw new Error('הכניסה נכשלה. בדקו את הפרטים.');
      },
      async sendMagicLink(email) {
        const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.href.split('#')[0] } });
        if (error) throw new Error('לא ניתן לשלוח קישור. הכניסה מותרת למשתמשים מוזמנים בלבד.');
      },
      async signOut() { await sb.auth.signOut(); },
    };
  }
  let token = opts.devToken || sessionStorage.getItem('planguard-dev-token') || '';
  const listeners = new Set<(s: AuthState) => void>();
  const emit = () => listeners.forEach((l) => l(token ? { status: 'signed_in', email: 'מצב פיתוח מקומי' } : { status: 'signed_out' }));
  return {
    mode: 'dev',
    async getToken() { return token || null; },
    onChange(cb) { listeners.add(cb); queueMicrotask(emit); return () => listeners.delete(cb); },
    async signInWithPassword(_e, pw) { token = pw.trim(); sessionStorage.setItem('planguard-dev-token', token); emit(); },
    async sendMagicLink() { throw new Error('קישור קסם זמין רק כאשר Supabase מוגדר.'); },
    async signOut() { token = ''; sessionStorage.removeItem('planguard-dev-token'); emit(); },
  };
}
