import { test, expect } from 'vitest';
import { costUsd, validateAnalysis, type Analysis } from '../src/ai/objections.ts';

const evidence = [
  { id: 'F:objectives', label: 'מטרות', value: 'x', source: 'XPLAN' },
  { id: 'L:1', label: 'ייעוד', value: {}, source: 'XPLAN' },
];
const point = (refs: string[], concern = 'ייתכן שינוי') => ({
  title: 't', category: 'אחר' as const, concern, who_may_be_affected: 'בעלי מגרשים סמוכים',
  evidence_refs: refs, what_to_verify: 'תקנון', strength: 'נמוכה' as const,
});

test('points must cite evidence we gave; unknown ids are dropped', () => {
  const a: Analysis = { summary: 's', gaps: [], points: [point(['F:objectives', 'X:9']), point(['X:1']), point([])] };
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
