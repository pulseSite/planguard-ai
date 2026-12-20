// Usage: npm run scan -- [--trigger schedule|manual|backfill] [--since YYYY-MM-DD] [--where "<arcgis where>"] [--limit N]
import { parseArgs } from 'node:util';
import { runScan, type Trigger } from './scan.ts';
import { closePool } from '../lib/db.ts';

const { values } = parseArgs({
  options: {
    trigger: { type: 'string', default: 'manual' },
    since: { type: 'string' },
    where: { type: 'string' },
    limit: { type: 'string' },
    'run-key': { type: 'string' },
  },
});

const trigger = values.trigger as Trigger;
if (!['schedule', 'manual', 'backfill'].includes(trigger)) throw new Error(`bad --trigger ${trigger}`);

const res = await runScan({
  trigger,
  since: values.since,
  where: values.where,
  limit: values.limit ? Number(values.limit) : undefined,
  runKey: values['run-key'],
  log: (m) => console.log(`[scan ${new Date().toISOString()}] ${m}`),
});
await closePool();
process.exit(res.status === 'failed' ? 1 : 0);
