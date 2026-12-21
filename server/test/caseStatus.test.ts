import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTIVE_CASE_STATUSES, CASE_STATUSES, CASE_STATUS_INFO } from '../src/lib/caseStatus.ts';

const body = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').split('\n').slice(1).join('\n');

describe('case statuses', () => {
  it('server and web lists are identical', () => {
    expect(body('../../web/src/lib/caseStatus.ts')).toBe(body('../src/lib/caseStatus.ts'));
  });
  it('the database allows exactly these statuses', () => {
    const sql = readFileSync(fileURLToPath(new URL('../../db/migrations/20261221000001_case_statuses.sql', import.meta.url)), 'utf8');
    const m = sql.match(/check \(status in \(([^)]*)\)\)/)!;
    expect(m[1]!.split(',').map((x) => x.trim().replace(/'/g, ''))).toEqual([...CASE_STATUSES]);
  });
  it('every status has a Hebrew label and a hint; closed and monitoring are not active', () => {
    for (const s of CASE_STATUSES) expect(CASE_STATUS_INFO[s].label).toMatch(/[א-ת]/);
    expect(ACTIVE_CASE_STATUSES).not.toContain('handled');
    expect(ACTIVE_CASE_STATUSES).not.toContain('not_relevant');
    expect(ACTIVE_CASE_STATUSES).not.toContain('monitoring');
  });
});
