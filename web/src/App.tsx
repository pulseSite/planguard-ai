import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { createApi, type ApiClient } from './lib/api';
import { createAuth, type AuthState } from './lib/auth';
import { fmtDateTime, fmtRelative } from './lib/format';
import { Radar, type RadarFilters } from './components/Radar';
import { MapView } from './components/MapView';
import { PlanPanel } from './components/PlanPanel';
import { CasesView, SourcesView, SettingsView } from './components/Views';
import { Login } from './components/Login';
import { CommandPalette } from './components/CommandPalette';
import { LocalNotices } from './components/LocalNotices';
import { DigestView, RenewalView } from './components/Extras';
import { IconBell, IconBuilding, IconCase, IconDigest, IconList, IconMap, IconMoon, IconPanel, IconRadar, IconSearch, IconSettings, IconSource, IconSun } from './components/icons';
import { Logo } from './components/Logo';
import { MavatReceive } from './components/MavatReceive';

export interface AppConfig {
  apiBase: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  devToken?: string;
  theme: 'dark' | 'light';
  basemapDark: string;
  basemapLight: string;
}

export type View = 'radar' | 'digest' | 'local' | 'renewal' | 'cases' | 'sources' | 'settings';
export type MobileTab = 'list' | 'map';

export interface Selection { planNumber: string; lon?: number | null; lat?: number | null; source: 'map' | 'list' | 'search' }

export function App({ config }: { config: AppConfig }) {
  const auth = useMemo(() => createAuth(config), [config.supabaseUrl, config.supabaseAnonKey, config.devToken]);
  const api: ApiClient = useMemo(() => createApi(config.apiBase, () => auth.getToken()), [auth, config.apiBase]);
  const [authState, setAuthState] = useState<AuthState>({ status: 'loading' });
  const [me, setMe] = useState<any>(null);
  const [meError, setMeError] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('planguard-theme') as 'dark' | 'light') || config.theme);
  const [view, setView] = useState<View>('radar');
  const [tab, setTab] = useState<MobileTab>('list');
  const [feedOpen, setFeedOpen] = useState(true);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [filters, setFilters] = useState<RadarFilters>({});
  const [noticeLaw, setNoticeLaw] = useState('');
  const [stats, setStats] = useState<any>(null);
  const [alerts, setAlerts] = useState<{ unread: number } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [caseToOpen, setCaseToOpen] = useState<string | null>(null);
  // Opened by the מבא"ת button (bookmark) to receive a plan's documents.
  const [receive, setReceive] = useState(() => location.hash === '#mavat-receive');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => auth.onChange(setAuthState), [auth]);
  useEffect(() => { localStorage.setItem('planguard-theme', theme); }, [theme]);
  useEffect(() => {
    const on = () => setOnline(true); const off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);

  const refreshStats = useCallback(() => {
    api.get('/api/stats').then(setStats).catch(() => {});
    api.get('/api/alerts').then(setAlerts).catch(() => {});
  }, [api]);

  useEffect(() => {
    if (authState.status !== 'signed_in') { setMe(null); return; }
    setMeError(null);
    api.get('/api/me').then((m) => { setMe(m); refreshStats(); }).catch((e) => setMeError(e.message));
  }, [authState.status, api, refreshStats]);

  // Ctrl/Cmd+K opens the command palette; "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(true); }
      if (e.key === 'Escape') { setPaletteOpen(false); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  const select = useCallback((s: Selection | null) => {
    setSelection(s);
    if (s) setView('radar');
  }, []);

  const rootProps = { ref: rootRef, className: 'pg-root', 'data-theme': theme, dir: 'rtl' as const, lang: 'he' };

  if (authState.status === 'loading') return <div {...rootProps}><div className="state" role="status">טוען…</div></div>;
  if (authState.status === 'signed_out') return <div {...rootProps}><Login auth={auth} /></div>;
  if (meError) {
    return (
      <div {...rootProps}>
        <div className="login"><div className="card" role="alert">
          <h2>אין הרשאת גישה</h2>
          <p>{meError}</p>
          <p className="muted small">הכניסה למערכת מותרת רק למשתמשים שהוזמנו. אם קיבלת הזמנה, פנה למנהל המערכת.</p>
          <button className="btn" onClick={() => auth.signOut()}>יציאה</button>
        </div></div>
      </div>
    );
  }
  if (!me) return <div {...rootProps}><div className="state" role="status">טוען הרשאות…</div></div>;
  if (receive) {
    return (
      <div {...rootProps}>
        <MavatReceive api={api} onOpenPlan={(n) => {
          history.replaceState(null, '', location.pathname + location.search);
          setReceive(false); select({ planNumber: n, source: 'search' });
        }} />
      </div>
    );
  }

  const nav: { id: View; label: string; icon: ReactElement }[] = [
    { id: 'radar', label: 'תוכניות', icon: <IconRadar /> },
    { id: 'digest', label: 'תקציר', icon: <IconDigest /> },
    { id: 'local', label: 'פרסומי ועדות', icon: <IconList /> },
    { id: 'renewal', label: 'התחדשות עירונית', icon: <IconBuilding /> },
    { id: 'cases', label: 'תיקים', icon: <IconCase /> },
    { id: 'sources', label: 'מקורות', icon: <IconSource /> },
    { id: 'settings', label: 'הגדרות', icon: <IconSettings /> },
  ];
  const lastScan = stats?.last_scan_at as string | undefined;
  const staleScan = lastScan ? Date.now() - new Date(lastScan).getTime() > 36 * 3600 * 1000 : true;

  return (
    <div {...rootProps}>
      <header className="hdr">
        <div className="brand"><Logo size={30} /><span>PlanGuard <span className="muted">AI</span></span></div>
        <button className="btn ghost feed-toggle" aria-label={feedOpen ? 'הסתרת פיד התכנון' : 'הצגת פיד התכנון'} aria-pressed={feedOpen} onClick={() => setFeedOpen((v) => !v)} style={{ display: view === 'radar' ? undefined : 'none' }}>
          <IconPanel />
        </button>
        <div className="search">
          <label className="sr-only" htmlFor="pg-search">חיפוש לפי מספר תוכנית, שם או יישוב</label>
          <input id="pg-search" type="search" placeholder="חיפוש מספר תוכנית / שם / יישוב" value={filters.q ?? ''}
            onChange={(e) => { setFilters((f) => ({ ...f, q: e.target.value || undefined })); setView('radar'); }} />
          <kbd>Ctrl K</kbd>
        </div>
        <div className="hdr-actions">
          <button className="btn scan-pill" onClick={() => setView('sources')} title={lastScan ? `סריקה אחרונה: ${fmtDateTime(lastScan)}` : 'לא בוצעה סריקה'}
            aria-label={`${lastScan ? `סריקה אחרונה ${fmtRelative(lastScan)}` : 'לא בוצעה סריקה'}${staleScan ? ' (מיושן)' : ''} — מעבר למצב מקורות`}>
            <span className="dot" style={{ background: staleScan ? 'var(--amber)' : 'var(--green)' }} aria-hidden="true" />
            <span className="txt">{lastScan ? `סריקה ${fmtRelative(lastScan)}` : 'אין סריקה'}</span>
          </button>
          <button className="btn" aria-label={`התראות${alerts?.unread ? `, ${alerts.unread} שלא נקראו` : ''}`} onClick={() => { setFilters((f) => ({ ...f, alertsOnly: !f.alertsOnly })); setView('radar'); }} aria-pressed={!!filters.alertsOnly}>
            <IconBell />{alerts?.unread ? <span className="badge num">{alerts.unread > 99 ? '99+' : alerts.unread}</span> : null}
          </button>
          <button className="btn" aria-label={theme === 'dark' ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'} onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}>
            {theme === 'dark' ? <IconSun /> : <IconMoon />}
          </button>
          <button className="btn" aria-label="פתיחת פלטת פקודות" onClick={() => setPaletteOpen(true)}><IconSearch /></button>
        </div>
      </header>
      {!online && <div className="offline" role="status">אין חיבור לרשת. הנתונים המוצגים עשויים להיות לא עדכניים.</div>}

      <div className="body" data-tab={tab}>
        <nav className="nav" aria-label="ניווט ראשי">
          {nav.map((n) => (
            <button key={n.id} aria-current={view === n.id ? 'page' : undefined} onClick={() => setView(n.id)} title={n.label}>
              {n.icon}<span className="lbl">{n.label}</span>
            </button>
          ))}
        </nav>

        {view === 'radar' ? (
          <>
            <Radar api={api} filters={filters} setFilters={setFilters} stats={stats} collapsed={!feedOpen}
              selected={selection?.planNumber ?? null} onSelect={(s) => { select(s); }}
              onOpenNotices={(law) => { setNoticeLaw(law); setView('local'); }} />
            <div className="mapwrap">
              <MapView api={api} theme={theme} basemap={theme === 'dark' ? config.basemapDark : config.basemapLight}
                selection={selection} onSelect={select} filters={filters} visible={tab === 'map'} />
            </div>
          </>
        ) : view === 'cases' ? (
          <CasesView api={api} openCaseId={caseToOpen} onOpenPlan={(n) => { setView('radar'); select({ planNumber: n, source: 'list' }); }} onChanged={refreshStats} />
        ) : view === 'digest' ? (
          <DigestView api={api} onOpenPlan={(n) => { setView('radar'); select({ planNumber: n, source: 'list' }); }} onOpenCase={(id) => { setCaseToOpen(id); setView('cases'); }} />
        ) : view === 'renewal' ? (
          <RenewalView api={api} onOpenPlan={(n) => { setView('radar'); select({ planNumber: n, source: 'list' }); }} />
        ) : view === 'local' ? (
          <LocalNotices api={api} law={noticeLaw} onLaw={setNoticeLaw} onOpenPlan={(n) => { setView('radar'); select({ planNumber: n, source: 'list' }); }} />
        ) : view === 'sources' ? (
          <SourcesView api={api} />
        ) : (
          <SettingsView api={api} me={me} auth={auth} />
        )}

        {selection && view === 'radar' && (
          <PlanPanel api={api} planNumber={selection.planNumber} onClose={() => setSelection(null)}
            onOpenCase={(id) => { setCaseToOpen(id); setView('cases'); refreshStats(); }} />
        )}

        <nav className="tabs" aria-label="ניווט נייד">
          <button aria-current={view === 'radar' && tab === 'list' ? 'page' : undefined} onClick={() => { setView('radar'); setTab('list'); }}><IconList /><span>תוצאות</span></button>
          <button aria-current={view === 'radar' && tab === 'map' ? 'page' : undefined} onClick={() => { setView('radar'); setTab('map'); }}><IconMap /><span>מפה</span></button>
          <button aria-current={view === 'cases' ? 'page' : undefined} onClick={() => setView('cases')}><IconCase /><span>תיקים</span></button>
          <button aria-current={view === 'digest' ? 'page' : undefined} onClick={() => setView('digest')}><IconDigest /><span>תקציר</span></button>
          <button aria-current={view === 'settings' ? 'page' : undefined} onClick={() => setView('settings')}><IconSettings /><span>הגדרות</span></button>
        </nav>
      </div>

      {paletteOpen && (
        <CommandPalette api={api} onClose={() => setPaletteOpen(false)}
          onPlan={(p) => { setPaletteOpen(false); select({ planNumber: p.plan_number, lon: p.lon, lat: p.lat, source: 'search' }); }}
          onView={(v) => { setPaletteOpen(false); setView(v); }}
          onToggleTheme={() => { setPaletteOpen(false); setTheme((t) => (t === 'dark' ? 'light' : 'dark')); }} />
      )}
    </div>
  );
}
