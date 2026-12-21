// PlanGuard relay for local committees' notices. Runs once a day on a small server in Israel, because the
// committees' public service does not answer servers abroad. It only fetches the public results pages the
// PlanGuard server lists, slowly (20 s apart), and sends the raw pages back; parsing and storage stay in PlanGuard.
// No logins, no CAPTCHA, no retries: it stops at the first block or rate-limit answer.
// Needs Node 18+. Settings come from /etc/planguard-relay.env: PLANGUARD_URL, RELAY_TOKEN.
const BASE = (process.env.PLANGUARD_URL ?? '').replace(/\/$/, '');
const TOKEN = process.env.RELAY_TOKEN ?? '';
const ALLOWED = 'https://handasi.complot.co.il/magicscripts/mgrqispi.dll?';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const auth = { Authorization: `Bearer ${TOKEN}` };

async function checkOnly() {
  // First-install check: can this server reach the committees' service at all? (one request, nothing sent to PlanGuard)
  const d = new Date(Date.now() - 7 * 86400000); const t = new Date();
  const f = (x) => `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`;
  const url = `${ALLOWED}appname=cixpa&prgname=GetPubsByDate&siteid=3&y=0&df=${f(d)}&dt=${f(t)}&arguments=siteid,y,df,dt`;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' }, signal: AbortSignal.timeout(30000) });
    const body = await r.text();
    const ok = r.status === 200 && /פרסומי/.test(body);
    console.log(ok ? 'CHECK OK: the committees service answers from this server.' : `CHECK FAILED: HTTP ${r.status}, ${body.length} bytes (not a results page).`);
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.log(`CHECK FAILED: ${e?.cause?.code ?? e?.message ?? e}`); process.exit(1);
  }
}

async function run() {
  if (!BASE.startsWith('https://') || TOKEN.length < 32) { console.error('missing PLANGUARD_URL or RELAY_TOKEN'); process.exit(2); }
  const jr = await fetch(`${BASE}/api/internal/relay/local-jobs`, { headers: auth, signal: AbortSignal.timeout(30000) });
  if (!jr.ok) { console.error(`PlanGuard refused the job list: HTTP ${jr.status}`); process.exit(3); }
  const { jobs, delay_ms } = await jr.json();
  if (!jobs?.length) return; // nothing due (PlanGuard hands out work once a day or when asked)
  let n = 0;
  for (const j of jobs) {
    if (typeof j.url !== 'string' || !j.url.startsWith(ALLOWED)) { console.error(`skipped a job outside the committees service: site ${j.site_id}`); continue; }
    const out = { site_id: j.site_id, status: 0, html: null, error: null };
    try {
      const r = await fetch(j.url, { headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' }, signal: AbortSignal.timeout(30000) });
      out.status = r.status;
      if (r.status === 200) out.html = (await r.text()).slice(0, 4_000_000);
    } catch (e) { out.error = String(e?.cause?.code ?? e?.message ?? e); }
    const pr = await fetch(`${BASE}/api/internal/relay/local-result`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(out), signal: AbortSignal.timeout(60000) });
    const res = await pr.json().catch(() => ({}));
    n++;
    console.log(`site ${j.site_id}: HTTP ${out.status}${out.error ? ` (${out.error})` : ''} → ${res.stored ?? '?'} new`);
    if (res.stop) { console.log(`stopped: ${res.reason ?? 'blocked'}`); break; }
    await sleep(Math.max(15000, Number(delay_ms) || 20000));
  }
  console.log(`done: ${n} committees`);
}

if (process.argv.includes('--check')) await checkOnly(); else await run();
