import { createHash } from 'node:crypto';
import type { CanonicalPlan } from './normalize.ts';
import { QUANTITY_FIELDS } from './normalize.ts';

export type EventType =
  | 'plan_new' | 'status_changed' | 'deposited' | 'approved'
  | 'objection_deadline_published' | 'quantities_changed' | 'geometry_changed';

export interface DetectedEvent {
  event_type: EventType;
  dedupe_key: string;
  title: string;
  detail: Record<string, unknown>;
  source_date: string | null;
  significance: 'high' | 'medium' | 'low';
}

type Stage = Pick<CanonicalPlan, 'status' | 'stage'>;
/** Values observed in XPLAN (station_desc / internet_short_status), Dec 2026. */
export const isDeposit = (p: Stage) => p.status === 'הפקדה להתנגדויות/השגות' || p.stage === 'פרסום הפקדה';
export const isApproved = (p: Stage) => p.stage === 'פרסום אישור' || p.stage === 'התכנית אושרה';

function key(sourceId: string, plan: string, type: string, payload: unknown): string {
  const h = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
  return `${sourceId}:${plan}:${type}:${h}`;
}

/**
 * Compare the previous canonical record (or null for a plan never seen) with the
 * current one and return deterministic events. The same transition always yields
 * the same dedupe_key, so reruns cannot create duplicates.
 */
export function detectEvents(sourceId: string, prev: CanonicalPlan | null, cur: CanonicalPlan): DetectedEvent[] {
  const out: DetectedEvent[] = [];
  const n = cur.plan_number;

  if (!prev) {
    out.push({
      event_type: 'plan_new',
      dedupe_key: key(sourceId, n, 'plan_new', n),
      title: `נקלטה לראשונה: ${cur.name ?? n}${cur.dates.received ? ` (התקבלה במוסד התכנון ${cur.dates.received.split('-').reverse().join('/')})` : ''}`,
      detail: { status: cur.status, stage: cur.stage },
      source_date: cur.dates.received ?? cur.dates.last_update,
      significance: isDeposit(cur) ? 'high' : 'medium',
    });
  } else {
    if ((prev.status ?? '') !== (cur.status ?? '') || (prev.stage ?? '') !== (cur.stage ?? '')) {
      const payload = { from: [prev.status, prev.stage], to: [cur.status, cur.stage] };
      const deposited = isDeposit(cur) && !isDeposit(prev);
      const approved = isApproved(cur) && !isApproved(prev);
      const type: EventType = deposited ? 'deposited' : approved ? 'approved' : 'status_changed';
      out.push({
        event_type: type,
        dedupe_key: key(sourceId, n, type, payload),
        title: deposited ? 'התוכנית הופקדה להתנגדויות' : approved ? 'התוכנית אושרה' : `שינוי סטטוס: ${cur.status ?? cur.stage ?? 'לא ידוע'}`,
        detail: { from_status: prev.status, from_stage: prev.stage, to_status: cur.status, to_stage: cur.stage },
        source_date: cur.dates.last_update,
        significance: deposited || approved ? 'high' : 'medium',
      });
    }
    const changedQ = Object.keys(QUANTITY_FIELDS).filter((k) => (prev.quantities[k] ?? 0) !== (cur.quantities[k] ?? 0));
    if (changedQ.length) {
      const changes = changedQ.map((k) => ({ field: k, label: QUANTITY_FIELDS[k]!.label, unit: QUANTITY_FIELDS[k]!.unit, from: prev.quantities[k] ?? null, to: cur.quantities[k] ?? null }));
      out.push({
        event_type: 'quantities_changed',
        dedupe_key: key(sourceId, n, 'quantities_changed', changes),
        title: 'שינוי בכמויות התוכנית (יח"ד / שטחים)',
        detail: { changes },
        source_date: cur.dates.last_update,
        significance: 'medium',
      });
    }
    if (prev.geometry_hash && cur.geometry_hash && prev.geometry_hash !== cur.geometry_hash) {
      out.push({
        event_type: 'geometry_changed',
        dedupe_key: key(sourceId, n, 'geometry_changed', cur.geometry_hash),
        title: 'שינוי בגבול התוכנית (קו כחול)',
        detail: {},
        source_date: cur.dates.last_update,
        significance: 'low',
      });
    }
  }

  const d = cur.dates.objection_deadline;
  if (d && d !== prev?.dates.objection_deadline) {
    out.push({
      event_type: 'objection_deadline_published',
      dedupe_key: key(sourceId, n, 'objection_deadline_published', d),
      title: 'פורסם תאריך אחרון להתנגדויות (דרוש אימות מול הפרסום הרשמי)',
      detail: { deadline: d, previous: prev?.dates.objection_deadline ?? null, source_field: 'pl_rejection_date' },
      source_date: cur.dates.newspaper_publication ?? cur.dates.gazette_publication ?? cur.dates.last_update,
      significance: 'high',
    });
  }
  return out;
}
