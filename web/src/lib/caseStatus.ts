// Case statuses. Kept identical to server/src/lib/caseStatus.ts (a test checks this).
export const CASE_STATUSES = ['new', 'learning', 'in_progress', 'with_professional', 'waiting', 'monitoring', 'handled', 'not_relevant'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];
export type CaseStatusGroup = 'active' | 'monitoring' | 'closed';

export const CASE_STATUS_INFO: Record<CaseStatus, { label: string; hint: string; group: CaseStatusGroup }> = {
  new: { label: 'חדש', hint: 'התיק נפתח וטרם התחלתי לבדוק אותו', group: 'active' },
  learning: { label: 'בלימוד', hint: 'קורא ולומד את התוכנית, התקנון והמסמכים', group: 'active' },
  in_progress: { label: 'בטיפול', hint: 'פועל בתיק: איסוף מסמכים, בירורים, ניסוח', group: 'active' },
  with_professional: { label: 'הועבר לעורך דין / בעל מקצוע', hint: 'נמסר לבדיקה של עורך דין, שמאי, אדריכל או מהנדס', group: 'active' },
  waiting: { label: 'ממתין לתגובה', hint: 'ממתין לתשובה מבעל מקצוע, מהוועדה או מהרשות', group: 'active' },
  monitoring: { label: 'במעקב בלבד', hint: 'אין מה לעשות כרגע, ממשיכים לעקוב אחרי שינויים בתוכנית', group: 'monitoring' },
  handled: { label: 'טופל', hint: 'הטיפול הסתיים', group: 'closed' },
  not_relevant: { label: 'לא רלוונטי', hint: 'התוכנית לא נוגעת אליי ואין צורך לטפל', group: 'closed' },
};

export const ACTIVE_CASE_STATUSES = CASE_STATUSES.filter((s) => CASE_STATUS_INFO[s].group === 'active');
export const caseStatusLabel = (s: string) => (CASE_STATUS_INFO as Record<string, { label: string }>)[s]?.label ?? s;
