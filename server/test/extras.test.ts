import { describe, expect, it } from 'vitest';
import { canonicalize } from '../src/worker/normalize.ts';
import { detectEvents } from '../src/worker/detect.ts';
import { checkPlanAgainstLaw, type Evidence } from '../src/ai/legal.ts';
import { buildTimeline } from '../src/api/timeline.ts';
import { buildIcs, foldLine } from '../src/api/ics.ts';
import { parseRenewalRecord, isUpcomingRenewal } from '../src/sources/renewal.ts';
import { esriPolygon, fetchPlanContext, CONTEXT_LAYERS } from '../src/sources/context.ts';
import { renderObjectionPackage } from '../src/api/objectionPackage.ts';
import { fixtureFeature } from './helpers.ts';

const canon = (over: Record<string, unknown> = {}) => canonicalize(fixtureFeature(over).properties as any, 'g1');
const APPROACHING = { station_desc: 'במילוי תנאים להפקדה', internet_short_status: 'החלטה על הפקדה' };

describe('early warning before deposit', () => {
  it('a plan entering "conditions for deposit" gets a high deposit_approaching event; the status change is low', () => {
    const e = detectEvents('xplan', canon(), canon(APPROACHING));
    const types = e.map((x) => x.event_type);
    expect(types).toContain('deposit_approaching');
    expect(e.find((x) => x.event_type === 'deposit_approaching')!.significance).toBe('high');
    expect(e.find((x) => x.event_type === 'status_changed')?.significance ?? 'low').toBe('low');
  });
  it('no repeat while the plan stays in that state', () => {
    const e = detectEvents('xplan', canon(APPROACHING), canon({ ...APPROACHING, internet_short_status: 'אחר' }));
    expect(e.map((x) => x.event_type)).not.toContain('deposit_approaching');
  });
  it('a plan first seen on its way to deposit gets the warning too', () => {
    expect(detectEvents('xplan', null, canon(APPROACHING)).map((x) => x.event_type)).toEqual(['plan_new', 'deposit_approaching']);
  });
  it('the objections stage is flagged from the source stage', () => {
    const e = detectEvents('xplan', canon(), canon({ station_desc: 'הפקדה להתנגדויות/השגות', internet_short_status: 'רישום  התנגדויות' }));
    expect(e.map((x) => x.event_type)).toContain('objections_stage');
  });
  it('legal checks treat an approaching plan as not deposited yet', () => {
    const X = 'מאגר';
    const ev: Evidence[] = [{ id: 'F:status', label: 'סטטוס', value: 'במילוי תנאים להפקדה', source: X }, { id: 'F:stage', label: 'שלב', value: 'החלטה על הפקדה', source: X }];
    const r = new Map(checkPlanAgainstLaw(ev).map((x) => [x.slug, x]));
    expect(r.get('deposit-approaching')?.status).toBe('info');
    expect(r.has('who-may-object')).toBe(false);
  });
});

describe('timeline', () => {
  const base = { today: '2026-12-21', plan: { status: 'הפקדה להתנגדויות/השגות', official_url: 'https://mavat.iplan.gov.il/x' }, deadlines: [], events: [], notices: [] };
  it('keeps an objection deadline "needs verification" and sorts steps by date', () => {
    const s = buildTimeline({ ...base, dates: { objection_deadline: '2027-02-01', newspaper_publication: '2026-12-01' } });
    expect(s.map((x) => x.label)).toEqual(['פרסום ההפקדה בעיתונים', 'מועד אחרון להתנגדויות']);
    expect(s[1]!.verification).toBe('needs_verification');
    expect(s[1]!.future).toBe(true);
  });
  it('a deposited plan without a deadline shows the gap instead of a date', () => {
    const s = buildTimeline({ ...base, dates: {} });
    expect(s.some((x) => x.kind === 'expected' && x.verification === 'gap' && x.date === null)).toBe(true);
  });
  it('recorded objections appear as member steps', () => {
    const s = buildTimeline({ ...base, dates: {}, objections: [{ filed_on: '2026-12-10', created_at: '2026-12-11', filed_by: 'other', filer_label: 'ועד שכונה', source_url: null, note: null }] });
    expect(s.find((x) => x.kind === 'objection')?.verification).toBe('member');
  });
});

describe('calendar file', () => {
  it('folds long Hebrew lines on character boundaries, at most 75 bytes', () => {
    const line = `SUMMARY:${'מועד אחרון להתנגדויות '.repeat(8)}`;
    const parts = foldLine(line).split('\r\n ');
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(75);
    expect(parts.join('')).toBe(line);
  });
  it('escapes commas, semicolons and new lines, and drops non-https links', () => {
    const ics = buildIcs([{ uid: 'a', date: '2027-02-01', title: 'א, ב; ג', description: 'שורה\nשנייה', url: 'http://x' }], new Date('2026-12-21T10:00:00Z'));
    expect(ics).toContain('SUMMARY:א\\, ב\\; ג');
    expect(ics).toContain('DESCRIPTION:שורה\\nשנייה');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270201');
    expect(ics).toContain('DTEND;VALUE=DATE:20270202');
    expect(ics).not.toContain('URL:');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

describe('renewal complexes', () => {
  it('parses a data.gov.il record and keeps only gov.il https links', () => {
    const r = parseRenewalRecord({ MisparMitham: '12', Yeshuv: ' חולון ', SemelYeshuv: '6600', ShemMitcham: 'מתחם בדיקה', YachadKayam: '40', YachadMutza: '160',
      TaarichHachraza: '05/03/2020', MisparTochnit: '502-0001', KishurLatar: 'https://mavat.iplan.gov.il/SV4/1/1', KishurLaMapa: 'https://evil.example/x',
      Maslul: 'רשויות', Status: 'תכנון סטטוטורי', Bebitzua: 'לא' })!;
    expect(r.complex_no).toBe(12);
    expect(r.city).toBe('חולון');
    expect(r.declared_on).toBe('2020-03-05');
    expect(r.plan_url).toBe('https://mavat.iplan.gov.il/SV4/1/1');
    expect(r.map_url).toBeNull();
    expect(r.in_execution).toBe(false);
    expect(isUpcomingRenewal(r.status)).toBe(true);
    expect(isUpcomingRenewal('תוכנית מאושרת')).toBe(false);
  });
  it('skips a record without a complex number', () => {
    expect(parseRenewalRecord({ Yeshuv: 'x' })).toBeNull();
  });
});

describe('what else applies at the location', () => {
  const poly = { type: 'Polygon', coordinates: [[[180000, 650000], [180100, 650000], [180100, 650100], [180000, 650000]]] };
  it('builds an ITM polygon query geometry', () => {
    const g = esriPolygon(poly);
    expect(g.spatialReference.wkid).toBe(2039);
    expect(g.rings).toHaveLength(1);
  });
  it('reports counts per layer and collects layer errors without failing the rest', async () => {
    let calls = 0;
    const f = async (url: string, init?: any) => {
      calls++;
      const body = String(init?.body ?? '');
      if (url.includes('/Shimour/')) return new Response('down', { status: 503 });
      if (body.includes('returnCountOnly=true')) return new Response(JSON.stringify({ count: url.includes('train_compilation') ? 2 : 0 }), { status: 200 });
      return new Response(JSON.stringify({ features: [{ attributes: { name: 'קו בדיקה' } }] }), { status: 200 });
    };
    const r = await fetchPlanContext(poly, f as any, 0);
    expect(calls).toBeGreaterThanOrEqual(CONTEXT_LAYERS.length);
    expect(r.errors.map((e) => e.key)).toEqual(['conservation']);
    expect(r.items.map((i) => i.key)).toEqual(['rail']);
    expect(r.items[0]!.count).toBe(2);
    expect(r.items[0]!.relation).toContain('מ׳ מגבול התוכנית');
  });
});

describe('objection package', () => {
  it('is a draft with placeholders, keeps the deadline unverified and holds no personal details', () => {
    const html = renderObjectionPackage({
      kase: { id: 'k1', status: 'learning' },
      plan: { plan_number: 'FIXTURE-001', name: 'תוכנית בדיקה (fixture)', status: 'הפקדה להתנגדויות/השגות', stage: 'פרסום הפקדה', official_url: 'https://mavat.iplan.gov.il/x', authority_level: 'ועדה מקומית', fields_json: { dates: { newspaper_publication: '2026-12-01' } } },
      deadlines: [{ deadline: '2027-02-01', verification_state: 'needs_verification', source_field: 'objection_deadline' }],
      analysis: null, legal: [], evidence: [], documents: [], objections: [{ filed_by: 'other', filer_label: 'ועד שכונה', filed_on: '2026-12-10', source_url: null, note: null }],
      today: '2026-12-21', generatedAt: new Date('2026-12-21T10:00:00Z'),
    } as any);
    expect(html).toContain('ועד שכונה');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('דרוש אימות');
    expect(html).toMatch(/אינ(ו|ה) ייעוץ משפטי/);
    expect(html).not.toMatch(/נזק/);
  });
});
