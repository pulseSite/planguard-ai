import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetTestDb, sql, fixtureFeature, fakeFetch } from './helpers.ts';

resetTestDb();
const { runScan } = await import('../src/worker/scan.ts');
const { closePool } = await import('../src/lib/db.ts');

const base = [
  fixtureFeature(),
  fixtureFeature({ objectid: 2, pl_number: 'FIXTURE-002', pl_name: 'תוכנית בדיקה 2 (fixture)' }, [[181000, 651000], [181050, 651000], [181050, 651050], [181000, 651000]]),
  fixtureFeature({ objectid: 3 }, [[180100, 650000], [180200, 650000], [180200, 650100], [180100, 650000]]), // second part of FIXTURE-001
];

beforeAll(async () => {
  const ws = await sql<{ id: string }>("insert into workspaces (name) values ('WS') returning id");
  await sql(`insert into watchlists (workspace_id, name, rules) values ($1, 'all', '{}')`, [ws[0]!.id]);
});
afterAll(closePool);

describe('scan', () => {
  it('first run ingests, merges multi-part plans and creates events', async () => {
    const r = await runScan({ trigger: 'test', where: '1=1', fetchImpl: fakeFetch(base), pageSize: 2, isFixture: true });
    expect(r.status).toBe('succeeded');
    expect(r.itemsNew).toBe(2);
    const plans = await sql('select plan_number, st_numgeometries(geom_itm) parts, round(st_area(geom_itm)) area, is_fixture from plans order by plan_number');
    expect(plans).toHaveLength(2);
    expect(Number(plans[0].area)).toBe(15000); // 100x100 square + 100x100/2 triangle
    expect(plans.every((p) => p.is_fixture)).toBe(true);
    expect((await sql('select count(*)::int n from alerts'))[0].n).toBe(r.eventsCreated);
  });

  it('rerun on unchanged data creates 0 events and 0 versions', async () => {
    const before = await sql('select (select count(*) from events)::int e, (select count(*) from plan_versions)::int v');
    const r = await runScan({ trigger: 'test', where: '1=1', fetchImpl: fakeFetch(base), pageSize: 2, isFixture: true });
    expect(r.itemsUnchanged).toBe(2);
    expect(r.eventsCreated).toBe(0);
    const after = await sql('select (select count(*) from events)::int e, (select count(*) from plan_versions)::int v');
    expect(after).toEqual(before);
  });

  it('a real change leads to exactly one event, even when re-run', async () => {
    const changed = base.map((f) => f.properties.pl_number === 'FIXTURE-002'
      ? fixtureFeature({ ...f.properties, station_desc: 'הפקדה להתנגדויות/השגות', internet_short_status: 'פרסום הפקדה' }, f.geometry.coordinates[0] as number[][])
      : f);
    const r1 = await runScan({ trigger: 'test', where: '1=1', fetchImpl: fakeFetch(changed), pageSize: 2, isFixture: true });
    expect(r1.itemsChanged).toBe(1);
    expect(r1.eventsCreated).toBe(1);
    const r2 = await runScan({ trigger: 'test', where: '1=1', fetchImpl: fakeFetch(changed), pageSize: 2, isFixture: true });
    expect(r2.eventsCreated).toBe(0);
    const ev = await sql("select event_type from events e join plans p on p.id = e.plan_id where p.plan_number = 'FIXTURE-002' order by e.id");
    expect(ev.map((e) => e.event_type)).toEqual(['plan_new', 'deposited']);
  });

  it('source failure is recorded, cursor is not advanced', async () => {
    const before = await sql("select cursor_value from source_cursors where source_id = 'xplan'");
    const r = await runScan({ trigger: 'test', since: '2026-12-01', fetchImpl: fakeFetch([], { failWith: 503 }), retryBackoffMs: 1 });
    expect(r.status).toBe('failed');
    const run = await sql('select status, errors from scan_runs where id = $1', [r.runId]);
    expect(run[0].status).toBe('failed');
    expect(JSON.stringify(run[0].errors)).toMatch(/503/);
    const after = await sql("select cursor_value, last_error from source_cursors where source_id = 'xplan'");
    expect(after[0].cursor_value).toEqual(before[0]?.cursor_value ?? null);
    expect(after[0].last_error).toMatch(/503/);
  }, 60_000);

  it('a scheduled run with the same key resumes instead of duplicating', async () => {
    const key = 'xplan:test-day:schedule';
    const r1 = await runScan({ trigger: 'schedule', runKey: key, where: '1=1', fetchImpl: fakeFetch([], { failWith: 500 }), retryBackoffMs: 1 });
    expect(r1.status).toBe('failed');
    const r2 = await runScan({ trigger: 'schedule', runKey: key, where: '1=1', fetchImpl: fakeFetch(base), pageSize: 2 });
    expect(r2.runId).toBe(r1.runId);
    expect(r2.status).toBe('succeeded');
    const r3 = await runScan({ trigger: 'schedule', runKey: key, where: '1=1', fetchImpl: fakeFetch(base) });
    expect(r3.status).toBe('skipped');
    expect((await sql('select count(*)::int n from scan_runs where run_key = $1', [key]))[0].n).toBe(1);
  }, 60_000);
});
