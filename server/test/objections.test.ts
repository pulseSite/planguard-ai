import { describe, it, test, expect } from 'vitest';
import { costUsd, validateAnalysis, evidenceHash, type Analysis } from '../src/ai/objections.ts';

const evidence = [
  { id: 'F:objectives', label: 'מטרות', value: 'x', source: 'XPLAN' },
  { id: 'L:1', label: 'ייעוד', value: {}, source: 'XPLAN' },
];
const point = (refs: string[], concern = 'ייתכן שינוי') => ({
  title: 't', category: 'אחר' as const, concern, who_may_be_affected: 'בעלי מגרשים סמוכים',
  evidence_refs: refs, what_to_verify: 'תקנון', strength: 'נמוכה' as const,
});

test('points must cite evidence we gave; unknown ids are dropped', () => {
  const a: Analysis = { summary: 's', gaps: [], legal_findings: [], points: [point(['F:objectives', 'X:9']), point(['X:1']), point([])] };
  const v = validateAnalysis(a, evidence);
  expect(v.points.length).toBe(1);
  expect(v.points[0]!.evidence_refs).toEqual(['F:objectives']);
});

test('harm wording is never shown as established', () => {
  const v = validateAnalysis({ summary: 's', gaps: [], points: [point(['L:1'], 'נזק לשטח הציבורי')] }, evidence);
  expect(!v.points[0]!.concern.includes('נזק')).toBe(true);
});

test('cost uses list prices, unknown models priced conservatively', () => {
  expect(costUsd('claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 100_000 })).toBe(6);
  expect(costUsd('mystery', { input_tokens: 1_000_000, output_tokens: 0 }) >= 6).toBe(true);
});

describe('precedents in the analysis', () => {
  const ev = [{ id: 'F:name', label: 'שם', value: 'x', source: 's' }, { id: 'PREC:4', label: 'תקדים: y', value: {}, source: 'https://example.gov.il' }];
  it('drops a point that cites only a precedent, keeps one that also cites the plan', () => {
    const pt = { title: 't', category: 'אחר', concern: 'c', who_may_be_affected: 'w', what_to_verify: 'v', strength: 'נמוכה' } as any;
    const out = validateAnalysis({ summary: 's', gaps: [], points: [{ ...pt, evidence_refs: ['PREC:4'] }, { ...pt, evidence_refs: ['PREC:4', 'F:name'] }] } as any, ev);
    expect(out.points).toHaveLength(1);
    expect(out.points[0]!.evidence_refs).toEqual(['PREC:4', 'F:name']);
  });
  it('leaves precedents out of the input hash so the library can grow without re-running analyses', () => {
    expect(evidenceHash(ev)).toBe(evidenceHash([ev[0]!]));
  });
});
