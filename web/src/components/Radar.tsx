import { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/api';
import { EVENT_LABELS, SIG_LABELS, fmtDate, fmtNum, todayIsrael } from '../lib/format';
import type { Selection } from '../App';
import { LawButtons, LawOptions, lawAbout, lawShort, type LawTopic } from './LawFilter';

export interface RadarFilters {
  q?: string;
  district?: string;
  municipality?: string;
  status?: string;
  type?: string;
  significance?: string;
  since?: string;
  alertsOnly?: boolean;
  openObjections?: boolean;
  inDeposit?: boolean;
  approaching?: boolean;
  /** Plans whose own data points at a section of the Planning and Building Law. */
  law?: LawTopic;
  lawLevel?: string;
  /** With `law`: approved plans instead of those one can still act on. */
  lawApproved?: boolean;
}

const daysAgo = (n: number) => {
  const d = new Date(`${todayIsrael()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

export function Radar(props: {
  api: ApiClient; filters: RadarFilters; setFilters: (f: (p: RadarFilters) => RadarFilters) => void;
  stats: any; collapsed: boolean; selected: string | null; onSelect: (s: Selection) => void;
  onOpenNotices: (law: LawTopic) => void;
}) {
  const { api, filters, setFilters } = props;
  const [facets, setFacets] = useState<any>(null);
  const [items, setItems] = useState<any[] | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // Default list: plans, most recently updated in the source first. The event feed opens when an event filter is chosen.
  const mode: 'plans' | 'events' | 'alerts' = filters.alertsOnly ? 'alerts' : !filters.q && !filters.openObjections && !filters.inDeposit && !filters.approaching && !filters.law && (filters.type || filters.significance || filters.since) ? 'events' : 'plans';

  // Section 197 is about approved plans only, so the stage filters do not apply to it.
  const s197 = filters.law === 's197';
  const lawApproved = !!filters.law && !s197 && !!filters.lawApproved && !filters.inDeposit && !filters.approaching;
  const status = s197 ? undefined : filters.inDeposit ? 'הפקדה להתנגדויות/השגות' : filters.approaching ? 'במילוי תנאים להפקדה' : lawApproved ? 'אישור' : filters.status;

  useEffect(() => { api.get('/api/facets').then(setFacets).catch(() => {}); }, [api]);

  const load = async (more = false) => {
    setError(null);
    try {
      if (mode === 'alerts') {
        const r = await api.get('/api/alerts');
        setItems(r.items); setCursor(null); return;
      }
      if (mode === 'plans') {
        const r = await api.get('/api/plans', { q: filters.q, district: filters.district, municipality: filters.municipality, open_objections: filters.openObjections ? 1 : undefined, status, law: filters.law, law_level: filters.law && filters.lawLevel, scope: s197 || lawApproved ? 'all' : undefined, cursor: more ? cursor : undefined, limit: 50 });
        setItems((prev) => (more ? [...(prev ?? []), ...r.items] : r.items)); setCursor(r.next_cursor); return;
      }
      const r = await api.get('/api/events', { district: filters.district, type: filters.type, significance: filters.significance, since: filters.since, cursor: more ? cursor : undefined, limit: 50 });
      setItems((prev) => (more ? [...(prev ?? []), ...r.items] : r.items)); setCursor(r.next_cursor);
    } catch (e: any) { setError(e.message); if (!more) setItems([]); }
  };

  useEffect(() => {
    setItems(null);
    const t = setTimeout(() => load(false), filters.q ? 250 : 0);
    return () => clearTimeout(t);
  }, [api, mode, filters.q, filters.district, filters.type, filters.significance, filters.since, filters.openObjections, filters.inDeposit, filters.approaching, filters.municipality, filters.status, filters.law, filters.lawLevel, lawApproved]);

  const s = props.stats;
  const kpi = (key: string, value: unknown, label: string, active: boolean, onClick: () => void) => (
    <button key={key} className="kpi" aria-pressed={active} onClick={onClick}>
      <span className="v num">{value === undefined ? '…' : fmtNum(value)}</span>
      <span className="k">{label}</span>
    </button>
  );
  const week = daysAgo(7);

  return (
    <aside className={`feed${props.collapsed ? ' collapsed' : ''}`} aria-label="פיד תכנון">
      <div className="feed-head">
        <h2>Planning Radar</h2>
        <div className="kpis">
          {kpi('new', s?.new_plans_7d, 'נקלטו לראשונה (7 ימים)', filters.type === 'plan_new' && filters.since === week,
            () => setFilters((f) => ({ ...f, law: undefined, alertsOnly: false, openObjections: false, q: undefined, type: f.type === 'plan_new' ? undefined : 'plan_new', since: f.type === 'plan_new' ? undefined : week })))}
          {kpi('status', s?.status_updates_7d, 'עדכוני סטטוס (7 ימים)', filters.type === 'status_changed,deposited,approved',
            () => setFilters((f) => ({ ...f, law: undefined, alertsOnly: false, openObjections: false, q: undefined, type: f.type === 'status_changed,deposited,approved' ? undefined : 'status_changed,deposited,approved', since: f.type === 'status_changed,deposited,approved' ? undefined : week })))}
          {kpi('deposit', s?.in_deposit, `בהפקדה לפי המקור · מועד עתידי: ${s ? fmtNum(s.open_deadlines) : '…'}`, !!filters.inDeposit,
            () => setFilters((f) => ({ ...f, alertsOnly: false, openObjections: false, law: f.law === 's197' ? undefined : f.law, approaching: false, inDeposit: !f.inDeposit })))}
          {kpi('approaching', s?.approaching_deposit, 'בדרך להפקדה (הוחלט להפקיד)', !!filters.approaching,
            () => setFilters((f) => ({ ...f, alertsOnly: false, openObjections: false, law: f.law === 's197' ? undefined : f.law, inDeposit: false, approaching: !f.approaching })))}
          {kpi('cases', s?.active_cases, 'תיקים פעילים', false, () => {})}
        </div>
        <LawButtons stats={s} active={filters.law}
          onPick={(law) => setFilters((f) => ({ ...f, alertsOnly: false, openObjections: false, inDeposit: false, approaching: false, status: undefined, lawLevel: undefined, lawApproved: false, law }))} />
        {filters.law === 's149' && !!s?.law?.notices_s149 && (
          <button className="btn law-notices" onClick={() => props.onOpenNotices('s149')}>לפרסומי הוועדות על הקלות ושימוש חורג ({fmtNum(s.law.notices_s149)})</button>
        )}
        <div className="filters" role="group" aria-label="סינון">
          <label className="sr-only" htmlFor="f-district">מחוז</label>
          <select id="f-district" value={filters.district ?? ''} onChange={(e) => setFilters((f) => ({ ...f, district: e.target.value || undefined }))}>
            <option value="">כל המחוזות</option>
            {facets?.districts.map((d: any) => <option key={d.v} value={d.v}>{d.v} ({fmtNum(d.n)})</option>)}
          </select>
          {mode === 'plans' && <>
            <label className="sr-only" htmlFor="f-muni">יישוב</label>
            <select id="f-muni" value={filters.municipality ?? ''} onChange={(e) => setFilters((f) => ({ ...f, municipality: e.target.value || undefined }))}>
              <option value="">כל היישובים</option>
              {facets?.municipalities.map((d: any) => <option key={d.v} value={d.v}>{d.v} ({fmtNum(d.n)})</option>)}
            </select>
            <LawOptions filters={filters} setFilters={setFilters} />
            {!filters.inDeposit && !filters.approaching && !filters.law && <>
              <label className="sr-only" htmlFor="f-status">סטטוס</label>
              <select id="f-status" value={filters.status ?? ''} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value || undefined }))}>
                <option value="">כל הסטטוסים</option>
                {facets?.statuses.map((d: any) => <option key={d.v} value={d.v}>{d.v} ({fmtNum(d.n)})</option>)}
              </select>
            </>}
          </>}
          {mode !== 'alerts' && !filters.q && !filters.inDeposit && !filters.approaching && !filters.openObjections && !filters.law && <>
            <label className="sr-only" htmlFor="f-type">סוג שינוי</label>
            <select id="f-type" value={filters.type ?? ''} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value || undefined }))}>
              <option value="">כל התוכניות (לפי עדכון אחרון)</option>
              {Object.entries(EVENT_LABELS).filter(([k]) => k !== 'document_new').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="status_changed,deposited,approved">כל עדכוני הסטטוס</option>
            </select>
            <label className="sr-only" htmlFor="f-sig">דחיפות</label>
            <select id="f-sig" value={filters.significance ?? ''} onChange={(e) => setFilters((f) => ({ ...f, significance: e.target.value || undefined }))}>
              <option value="">כל רמות הדחיפות (אירועים)</option>
              {Object.entries(SIG_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </>}
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }} aria-live="polite">
          {mode === 'alerts' ? 'התראות לפי רשימות המעקב' : mode === 'plans' ? (filters.law ? lawAbout(filters.law) : filters.approaching ? 'תוכניות שהוחלט להפקיד ונמצאות במילוי תנאים להפקדה (התראה מוקדמת, עוד אין מועד התנגדות)' : filters.inDeposit ? 'תוכניות בהפקדה להתנגדויות לפי מאגר התוכניות של מנהל התכנון (מועדים דורשים אימות)' : filters.openObjections ? 'תוכניות עם מועד התנגדות עתידי (דרוש אימות)' : filters.q ? 'תוצאות חיפוש תוכניות' : 'תוכניות לפי עדכון אחרון במקור') : 'אירועים שזוהו בסריקות'}
          {items ? ` · ${fmtNum(items.length)}${cursor ? '+' : ''} פריטים` : ''}
        </p>
      </div>
      <div className="list">
        {items === null && <div role="status" aria-label="טוען">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton" />)}</div>}
        {error && <div className="state err" role="alert">{error}</div>}
        {items?.length === 0 && !error && <div className="state">{mode === 'events' ? 'לא זוהו אירועים בסינון הנוכחי. זה מבוסס על הסריקות שבוצעו בפועל, ראו מצב מקורות.' : 'לא נמצאו תוצאות.'}</div>}
        {!!items?.length && <div role="listbox" aria-label="תוצאות">
        {items.map((it) => mode === 'events' ? (
          <button key={`e${it.id}`} className="item" role="option" aria-selected={props.selected === it.plan_number}
            onClick={() => props.onSelect({ planNumber: it.plan_number, lon: it.lon, lat: it.lat, source: 'list' })}>
            <span className="m"><span className={`sig ${it.significance}`}>{SIG_LABELS[it.significance]}</span><span>{EVENT_LABELS[it.event_type]}</span>{it.is_fixture && <span className="fixture-tag">נתון בדיקה</span>}</span>
            <span className="t">{it.plan_name ?? it.plan_number}</span>
            <span className="m"><bdi className="num ltr">{it.plan_number}</bdi><span>{it.municipality ?? it.district ?? ''}</span><span>זוהה {fmtDate(it.detected_at)}</span></span>
            <span className="m">{it.title}</span>
          </button>
        ) : mode === 'alerts' ? (
          <button key={`a${it.id}`} className="item" role="option" aria-selected={props.selected === it.plan_number}
            onClick={() => { props.onSelect({ planNumber: it.plan_number, source: 'list' }); if (!it.acknowledged_at) api.post(`/api/alerts/${it.id}/ack`).catch(() => {}); }}>
            <span className="m"><span className={`sig ${it.significance}`}>{SIG_LABELS[it.significance]}</span>{!it.acknowledged_at && <span>חדש</span>}<span>{it.watchlist}</span></span>
            <span className="t">{it.plan_name ?? it.plan_number}</span>
            <span className="m">{it.title}</span>
          </button>
        ) : (
          <button key={`p${it.id}`} className="item" role="option" aria-selected={props.selected === it.plan_number}
            onClick={() => props.onSelect({ planNumber: it.plan_number, lon: it.lon, lat: it.lat, source: 'list' })}>
            <span className="t">{it.name ?? it.plan_number}</span>
            <span className="m"><bdi className="num ltr">{it.plan_number}</bdi><span>{it.municipality ?? it.district}</span><span>{it.status}</span></span>
            {filters.law
              ? it.law?.filter((l: any) => l.topic === filters.law).map((l: any) => (
                <span key={l.topic} className="m"><span className="status-chip">{l.until ? <>סעיף 197: תביעת פיצויים עד כ־{fmtDate(l.until)}</> : l.label} · דרוש אימות</span></span>))
              : !!it.law?.length && <span className="m"><span className="status-chip">לבדיקה לפי סעיף {it.law.map((l: any) => lawShort(l.topic)).join(', ')}</span></span>}
            {it.status === 'במילוי תנאים להפקדה' && <span className="m"><span className="status-chip">התראה מוקדמת: בדרך להפקדה, הוחלט להפקיד</span></span>}
            {!it.last_publication_date && String(it.status ?? '').includes('77/78') && <span className="m"><span className="status-chip">התראה מוקדמת: תוכנית בהכנה (סעיף 77/78), טרם הופקדה</span></span>}
            {it.last_publication_date && <span className="m"><span>פורסמה {fmtDate(it.last_publication_date)}</span>
              {(() => {
                // A deadline from the source is shown only while it is still ahead. Otherwise an estimate:
                // 60 days from the later publication (planning law s.102), always marked as needing verification.
                const today = todayIsrael();
                if (it.objection?.deadline && it.objection.deadline >= today)
                  return <span className="sig medium">התנגדויות עד {fmtDate(it.objection.deadline)} · {it.objection.state === 'verified' ? 'אומת' : 'דרוש אימות'}</span>;
                if (it.status === 'הפקדה להתנגדויות/השגות') {
                  const d = new Date(`${String(it.last_publication_date).slice(0, 10)}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 60);
                  const est = d.toISOString().slice(0, 10);
                  if (est >= today) return <span className="sig medium" title="הערכה: 60 יום מהפרסום המאוחר. יש לבדוק מול הפרסום הרשמי.">התנגדויות עד כ-{fmtDate(est)} · הערכה, דרוש אימות</span>;
                }
                return null;
              })()}
            </span>}
          </button>
        ))}
        </div>}
        {cursor && <button className="btn more" disabled={loadingMore} onClick={async () => { setLoadingMore(true); await load(true); setLoadingMore(false); }}>{loadingMore ? 'טוען…' : 'טעינת עוד'}</button>}
      </div>
    </aside>
  );
}
