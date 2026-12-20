import { describe, expect, it } from 'vitest';
import { canonicalize, canonicalHash, groupFeatures } from '../src/worker/normalize.ts';
import { detectEvents } from '../src/worker/detect.ts';
import { fixtureFeature } from './helpers.ts';
import { arcgisDateToIsraelDate } from '../src/lib/time.ts';

const canon = (over: Record<string, unknown> = {}) => canonicalize(fixtureFeature(over).properties as any, 'g1');

describe('normalize', () => {
  it('hash ignores last_update_date only', () => {
    expect(canonicalHash(canon())).toBe(canonicalHash(canon({ last_update_date: Date.UTC(2026, 11, 15) })));
    expect(canonicalHash(canon())).not.toBe(canonicalHash(canon({ station_desc: 'אישור' })));
  });
  it('reads XPLAN dates as Israeli calendar dates', () => {
    expect(arcgisDateToIsraelDate(Date.UTC(2026, 11, 3))).toBe('2026-12-03');
    expect(arcgisDateToIsraelDate(Date.UTC(2026, 11, 2, 22))).toBe('2026-12-03'); // local midnight stored in UTC
  });
  it('groups multi-part features of the same plan', () => {
    const g = groupFeatures([fixtureFeature(), fixtureFeature({ objectid: 2 })]);
    expect(g.size).toBe(1);
    expect(g.get('FIXTURE-001')!.geometries).toHaveLength(2);
  });
});

describe('detectEvents', () => {
  it('new plan → one plan_new event', () => {
    const e = detectEvents('xplan', null, canon());
    expect(e.map((x) => x.event_type)).toEqual(['plan_new']);
  });
  it('deposit transition → deposited (high)', () => {
    const e = detectEvents('xplan', canon(), canon({ station_desc: 'הפקדה להתנגדויות/השגות', internet_short_status: 'פרסום הפקדה' }));
    expect(e[0]!.event_type).toBe('deposited');
    expect(e[0]!.significance).toBe('high');
  });
  it('same transition always yields the same dedupe key', () => {
    const a = detectEvents('xplan', canon(), canon({ station_desc: 'אישור', internet_short_status: 'פרסום אישור' }));
    const b = detectEvents('xplan', canon(), canon({ station_desc: 'אישור', internet_short_status: 'פרסום אישור' }));
    expect(a[0]!.dedupe_key).toBe(b[0]!.dedupe_key);
    expect(a[0]!.event_type).toBe('approved');
  });
  it('objection deadline appearing → event flagged for verification', () => {
    const e = detectEvents('xplan', canon(), canon({ pl_rejection_date: Date.UTC(2027, 0, 20) }));
    expect(e.map((x) => x.event_type)).toContain('objection_deadline_published');
    expect(e.find((x) => x.event_type === 'objection_deadline_published')!.title).toMatch(/דרוש אימות/);
  });
  it('no change → no events', () => {
    expect(detectEvents('xplan', canon(), canon())).toEqual([]);
  });
  it('quantity change → quantities_changed', () => {
    const e = detectEvents('xplan', canon(), canon({ quantity_delta_120: 24 }));
    expect(e.map((x) => x.event_type)).toEqual(['quantities_changed']);
  });
});
