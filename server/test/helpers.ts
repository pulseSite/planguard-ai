import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

// Tests run against a throwaway database. TEST_DATABASE_ADMIN_URL must point at a server
// where the test user may create databases (local Postgres+PostGIS).
const admin = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgresql://postgres@localhost:5432/postgres?host=/tmp';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function resetTestDb(name = 'planguard_test'): string {
  const url = new URL(admin);
  const target = admin.replace(/\/postgres(\?|$)/, `/${name}$1`);
  execFileSync('psql', [admin, '-q', '-c', `drop database if exists ${name} with (force)`, '-c', `create database ${name}`], { stdio: 'pipe' });
  execFileSync('bash', [path.join(root, 'scripts/db-local.sh')], { env: { ...process.env, DATABASE_URL: target }, stdio: 'pipe' });
  void url;
  process.env.DATABASE_URL = target;
  return target;
}

export async function sql<T extends pg.QueryResultRow = any>(q: string, args: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try { return (await c.query<T>(q, args)).rows; } finally { await c.end(); }
}

/** A labelled fixture feature shaped exactly like XPLAN's GeoJSON output (EPSG:2039 coordinates). */
export function fixtureFeature(over: Record<string, unknown> = {}, ring?: number[][]) {
  const r = ring ?? [[180000, 650000], [180100, 650000], [180100, 650100], [180000, 650100], [180000, 650000]];
  return {
    type: 'Feature' as const,
    properties: {
      objectid: 1, mp_id: 9000001, pl_id: 9100001, pl_number: 'FIXTURE-001', pl_name: 'תוכנית בדיקה (fixture)',
      district_name: 'מרכז', plan_county_name: 'עיר בדיקה', ja_concat: 'ועדת בדיקה', station_desc: 'בבדיקה תכנונית',
      internet_short_status: 'קיום תנאי סף', pl_url: 'https://mavat.iplan.gov.il/SV4/1/9000001/310',
      last_update_date: Date.UTC(2026, 11, 10), quantity_delta_120: 10,
      ...over,
    },
    geometry: { type: 'Polygon' as const, coordinates: [r] },
  };
}

/** Fake fetch serving a fixed list of features with ArcGIS-style paging. */
export function fakeFetch(features: ReturnType<typeof fixtureFeature>[], opts: { failWith?: number } = {}) {
  return async (url: string) => {
    if (opts.failWith) return new Response('unavailable', { status: opts.failWith });
    const u = new URL(url);
    const offset = Number(u.searchParams.get('resultOffset'));
    const count = Number(u.searchParams.get('resultRecordCount'));
    // Same ordering as the real query: pl_number ASC, objectid ASC.
    const sorted = [...features].sort((a, b) => String(a.properties.pl_number).localeCompare(String(b.properties.pl_number)) || Number(a.properties.objectid) - Number(b.properties.objectid));
    const page = sorted.slice(offset, offset + count);
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: page, exceededTransferLimit: offset + count < features.length }), { status: 200 });
  };
}
