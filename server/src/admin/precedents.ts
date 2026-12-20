// Precedent library CLI (service credentials only).
//   npm run precedents -w server -- sql  > ../db/migrations/<next>_precedents_seed.sql   (regenerate the seed migration)
//   npm run precedents -w server -- load                                                  (upsert server/data/precedents.json into DATABASE_URL)
import { withService, closePool } from '../lib/db.ts';
import { loadPrecedents, readPrecedentFile, seedSql } from '../ai/precedents.ts';

const cmd = process.argv[2];
if (cmd === 'sql') {
  process.stdout.write(seedSql());
} else if (cmd === 'load') {
  const n = await withService((c) => loadPrecedents(c, readPrecedentFile()));
  console.log(`precedents: ${n} upserted`);
  await closePool();
} else {
  console.error('usage: precedents sql|load');
  process.exit(1);
}
