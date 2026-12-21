import { CASE_STATUS_INFO, caseStatusLabel, type CaseStatusGroup } from '../lib/caseStatus';

export const groupOf = (s: string): CaseStatusGroup => (CASE_STATUS_INFO as Record<string, { group: CaseStatusGroup }>)[s]?.group ?? 'active';

/** Status chip: colour plus a text label (never colour alone). */
export function CaseStatusChip({ status }: { status: string }) {
  return <span className={`status-chip case-st case-st-${groupOf(status)}`} data-status={status}>{caseStatusLabel(status)}</span>;
}
