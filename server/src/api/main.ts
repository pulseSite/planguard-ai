import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildApp } from './app.ts';
import { config } from '../lib/config.ts';
import { withService } from '../lib/db.ts';
import { runScan } from '../worker/scan.ts';

const app = await buildApp();

// Serve the built custom element (for Wix "Server URL") when present.
const elementPath = process.env.ELEMENT_JS_PATH ?? path.resolve('web/dist/element/planguard-app.js');
app.get('/element/planguard-app.js', async (_req, reply) => {
  try {
    const js = await readFile(elementPath);
    return reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'public, max-age=300').header('Access-Control-Allow-Origin', '*').send(js);
  } catch {
    return reply.code(404).send({ error: 'element not built' });
  }
});

await app.listen({ port: config.port(), host: '0.0.0.0' });

// First start on an empty database: load all plans once, in the background.
// A database error here must not take the API down: log it and keep serving /api/health.
try {
  const empty = await withService(async (c) => (await c.query<{ n: number }>("select count(*)::int n from plans where source_id = 'xplan'")).rows[0]!.n === 0);
  if (empty && process.env.AUTO_BACKFILL !== '0') {
    app.log.info('empty database — starting national backfill');
    runScan({ trigger: 'backfill', since: '2000-01-01', log: (m) => app.log.info(m) }).catch((e) => app.log.error(e));
  }
} catch (e) {
  app.log.error({ err: e instanceof Error ? e.message : String(e) }, 'database check at startup failed; API keeps running');
}
