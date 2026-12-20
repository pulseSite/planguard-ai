import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { withService } from './db.ts';

/**
 * Apply db/migrations/*.sql that this database has not seen yet, in name order, all in one transaction (any failure applies none).
 * A database set up by hand before this existed (core tables present, no bookkeeping) is treated as having
 * the first migration applied. Migrations after the first are written to be idempotent as well.
 */
export async function migrate(dir = process.env.MIGRATIONS_DIR ?? path.resolve('db/migrations'), log: (m: string) => void = console.log): Promise<string[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  } catch {
    log(`migrations: folder ${dir} not found, skipping`);
    return [];
  }
  return withService(async (c) => {
    await c.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    await c.query('revoke all on public.schema_migrations from public');
    const done = new Set((await c.query<{ name: string }>('select name from public.schema_migrations')).rows.map((r) => r.name));
    if (done.size === 0 && files[0]) {
      const core = await c.query("select to_regclass('public.plans') is not null as present");
      if (core.rows[0].present) {
        await c.query('insert into public.schema_migrations (name) values ($1) on conflict do nothing', [files[0]]);
        done.add(files[0]);
      }
    }
    const applied: string[] = [];
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(path.join(dir, f), 'utf8');
      try {
        await c.query(sql);
        await c.query('insert into public.schema_migrations (name) values ($1)', [f]);
        applied.push(f);
        log(`migrations: applied ${f}`);
      } catch (e) {
        throw new Error(`migration ${f} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return applied;
  });
}
