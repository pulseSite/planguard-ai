import { describe, it, expect } from 'vitest';
import { addMonths, checkPlanAgainstLaw, legalEvidence, PROVISIONS, LAW_SOURCES, type Evidence } from '../src/ai/legal.ts';
import { validateAnalysis, evidenceHash } from '../src/ai/objections.ts';

const X = 'מאגר התוכניות של מנהל התכנון';
const f = (id: string, label: string, value: unknown): Evidence => ({ id, label, value, source: X });
const deposited = (over: Evidence[] = []): Evidence[] => [
  f('F:name', 'שם התוכנית', 'תוכנית בדיקה (fixture)'),
  f('F:status', 'סטטוס', 'הפקדה להתנגדויות/השגות'),
  f('F:stage', 'שלב', 'פרסום הפקדה'),
  ...over,
];
const bySlug = (ev: Evidence[]) => new Map(checkPlanAgainstLaw(ev).map((r) => [r.slug, r]));

describe('provisions', () => {
  it('every provision names a law, a section, and an https source', () => {
    for (const p of PROVISIONS) {
      expect(p.section).toBeTruthy();
      expect(LAW_SOURCES[p.source].url.startsWith('https://')).toBe(true);
      expect(p.requirement_he).not.toMatch(/נזק/);
    }
  });
  it('adds calendar months, clamping to the end of the month', () => {
    expect(addMonths('2026-12-01', 2)).toBe('2027-02-01');
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
  });
});

describe('objection period (section 102)', () => {
  it('flags a deadline shorter than two months from the newspaper publication', () => {
    const r = bySlug(deposited([f('D:newspaper_publication', 'תאריך', '2026-12-01'), f('D:objection_deadline', 'תאריך', '2027-01-15')])).get('objection-period')!;
    expect(r.status).toBe('possible_gap');
    expect(r.evidence_refs).toEqual(expect.arrayContaining(['D:newspaper_publication', 'D:objection_deadline']));
    expect(r.source_url).toContain('%D7%A1%D7%A2%D7%99%D7%A3_102');
  });
  it('a deadline within two to three months still needs verification, never "verified"', () => {
    const r = bySlug(deposited([f('D:newspaper_publication', 'תאריך', '2026-12-01'), f('D:objection_deadline', 'תאריך', '2027-02-01')])).get('objection-period')!;
    expect(r.status).toBe('verify');
    expect(r.recommendation_he).toContain('דרוש אימות');
  });
  it('plans not in deposit (and approved plans with an old deadline) get no deposit checks', () => {
    const early = bySlug([f('F:status', 'סטטוס', 'בבדיקה תכנונית')]);
    expect(early.has('objection-period')).toBe(false);
    const approved = bySlug([f('F:status', 'סטטוס', 'אישור'), f('F:stage', 'שלב', 'פרסום אישור'), f('D:objection_deadline', 'תאריך', '2025-01-01')]);
    expect(approved.has('objection-period')).toBe(false);
    expect(approved.get('compensation-197')?.status).toBe('info');
  });
});

describe('subject checks cite the evidence that triggered them', () => {
  it('trees, coast, antiquities, agricultural land, re-parcelling', () => {
    const r = bySlug(deposited([
      f('L:1', 'ייעוד קרקע: קרקע חקלאית', {}), f('E:1', 'סימון בתוכנית: עץ לכריתה', { כמות: 4 }),
      f('E:2', 'סימון בתוכנית: אתר עתיקות', { כמות: 1 }), f('L:2', 'ייעוד קרקע: חוף רחצה', {}),
      f('F:objectives', 'מטרות', 'איחוד וחלוקה ללא הסכמת בעלים'),
    ]));
    expect(r.get('mature-trees')!.evidence_refs).toEqual(['E:1']);
    expect(r.get('agricultural-land')!.evidence_refs).toEqual(['L:1']);
    expect(r.get('antiquities')!.evidence_refs).toEqual(['E:2']);
    expect(r.get('coastal-environment')!.evidence_refs).toContain('L:2');
    expect(r.get('reparcelling')!.evidence_refs).toEqual(['F:objectives']);
  });
  it('short words do not match inside others (עץ in יועץ, נחל in נחלה)', () => {
    const r = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), f('F:objectives', 'מטרות', 'תוספת נחלה וחדר ליועץ')]);
    expect(r.has('mature-trees')).toBe(false);
    expect(r.has('eia')).toBe(false);
  });
  it('mandatory environmental impact subjects', () => {
    const r = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), f('F:objectives', 'מטרות', 'הקמת תחנת כוח')]);
    expect(r.get('eia')!.finding_he).toContain('2(1)');
  });
  it('a relief next to added floors points at section 151, but only as something to verify', () => {
    const r = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), f('F:objectives', 'מטרות', 'הקלה לתוספת קומה נוספת')]).get('relief-limits')!;
    expect(r.status).toBe('verify');
    expect(r.recommendation_he).toContain('151(ב)(1)');
  });
  it('objectives that cite section 62א trigger the local-authority check', () => {
    const r = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), f('F:objectives', 'מטרות', 'פיצול מגרש לפי סעיף 62א (א) (25)')]).get('local-authority-62a')!;
    expect(r.evidence_refs).toContain('F:objectives');
  });
  it('added housing with layers not read yet is only something to verify', () => {
    const q = f('Q:quantity_delta_120', 'כמות', { כמות: 50 });
    expect(bySlug([f('F:status', 'סטטוס', 'בבדיקה'), q]).get('public-allocation')!.status).toBe('verify');
  });
  it('added housing with no public land use is a possible gap; with one it only needs checking', () => {
    const small = f('Q:quantity_delta_120', 'כמות', { כמות: 5 });
    expect(bySlug([f('F:status', 'סטטוס', 'בבדיקה'), small, f('L:1', 'ייעוד קרקע: מגורים ד', {})]).has('public-allocation')).toBe(false);
    const q = f('Q:quantity_delta_120', 'כמות בתוכנית: שינוי ביחידות דיור', { כמות: 120, יחידה: 'יח"ד' });
    const none = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), q, f('L:1', 'ייעוד קרקע: מגורים ד', {})]).get('public-allocation')!;
    expect(none.status).toBe('possible_gap');
    expect(none.evidence_refs).toEqual(['Q:quantity_delta_120', 'L:1']);
    const some = bySlug([f('F:status', 'סטטוס', 'בבדיקה'), q, f('L:1', 'ייעוד קרקע: מגורים ד', {}), f('L:2', 'ייעוד קרקע: שטח ציבורי פתוח', {})]).get('public-allocation')!;
    expect(some.status).toBe('verify');
  });
  it('possible gaps come first and every result cites plan evidence', () => {
    const rs = checkPlanAgainstLaw(deposited([f('D:newspaper_publication', 'תאריך', '2026-12-01'), f('D:objection_deadline', 'תאריך', '2026-12-20')]));
    expect(rs[0]!.status).toBe('possible_gap');
    for (const r of rs) expect(r.evidence_refs.length).toBeGreaterThan(0);
  });
});

describe('legal findings in the AI analysis', () => {
  const ev = deposited([f('E:1', 'סימון בתוכנית: עץ לכריתה', {})]);
  const all = [...ev, ...legalEvidence(checkPlanAgainstLaw(ev))];
  const finding = (law_refs: string[], evidence_refs: string[]) =>
    ({ title: 't', law_refs, status: 'דרוש אימות' as const, finding: 'נזק לעצים', recommendation: 'r', evidence_refs });
  it('keeps a finding that cites a given provision and plan evidence; drops the rest', () => {
    const out = validateAnalysis({ summary: 's', gaps: [], points: [], legal_findings: [
      finding(['LAW:mature-trees'], ['E:1']),
      finding(['LAW:mature-trees'], []),          // no plan evidence
      finding(['LAW:invented'], ['E:1']),         // provision we did not give
      finding(['LAW:mature-trees'], ['LAW:mature-trees']),
    ] }, all);
    expect(out.legal_findings).toHaveLength(1);
    expect(out.legal_findings[0]!.finding).not.toContain('נזק');
  });
  it('analyses stored before legal findings existed still validate', () => {
    expect(validateAnalysis({ summary: 's', gaps: [], points: [] }, all).legal_findings).toEqual([]);
  });
  it('provisions stay out of the input hash', () => {
    expect(evidenceHash(all)).toBe(evidenceHash(ev));
  });
});
