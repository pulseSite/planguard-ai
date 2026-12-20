import { describe, expect, it } from 'vitest';
import { renderPlanReport } from '../src/api/planReport.ts';

const base = {
  plan: { plan_number: '101-0000001', name: 'תוכנית <script>', status: 'הפקדה', last_publication_date: '2026-12-01', objectives: null },
  dates: {}, deadlines: [], landuse: [], entities: [], featuresCheckedAt: null, analysis: null, evidence: [], documents: [], notices: [], events: [], today: '2026-12-20',
};

describe('plan handoff report', () => {
  it('escapes source text, shows gaps and marks the estimated deadline as unverified', () => {
    const html = renderPlanReport(base);
    expect(html).not.toContain('<script>ת');
    expect(html).toContain('תוכנית &lt;script&gt;');
    expect(html).toContain('הערכה בלבד');
    expect(html).toContain('דרוש אימות');
    expect(html).toContain('לא הועלו מסמכי תוכנית');
    expect(html).toContain('עדיין אין ניתוח');
    expect(html).not.toMatch(/טלפון|דוא"ל|[\w.]+@[\w-]+\.\w/);
  });

  it('labels evidence refs with document type and page', () => {
    const html = renderPlanReport({ ...base,
      documents: [{ id: 7, doc_type: 'takanon', size_bytes: 2048, created_at: '2026-12-20T10:00:00Z' }],
      analysis: { status: 'succeeded', created_at: '2026-12-20T10:00:00Z', result: { summary: 's', gaps: [], points: [
        { title: 'א', category: 'תנועה וחניה', concern: 'c', what_to_verify: 'v', strength: 'גבוהה', evidence_refs: ['DOC:7#p12'] }] } } });
    expect(html).toContain('תקנון (הוראות התוכנית), עמ&#39; 12');
    expect(html).toContain('טיוטה שהופקה בעזרת בינה מלאכותית');
  });
});
