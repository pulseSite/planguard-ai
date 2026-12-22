// PlanGuard helper for a plan page on mavat.iplan.gov.il, run from a bookmark the member clicks.
// It runs only in the member's own browser, after the member opened the page (and passed any check
// there themselves). It clicks the plan's binding documents one at a time, a few seconds apart, the
// same way a person would, and hands the PDFs to the PlanGuard window. It never calls the site's
// API itself, never retries a blocked request, and skips administrative files (forms, agreements,
// letters) because they can hold personal details. APP_URL is filled in when the bookmark is built.
(async () => {
  const APP_URL = '__APP_URL__';
  const APP_ORIGIN = new URL(APP_URL).origin;
  const MAX_FILES = 8;
  const PAUSE_MS = 4000;
  if (location.hostname !== 'mavat.iplan.gov.il' || !/^\/SV4\//.test(location.pathname)) {
    alert('יש ללחוץ על הכפתור כשדף של תוכנית פתוח באתר מבא"ת.');
    return;
  }
  if (window.__planguardRunning) return;
  window.__planguardRunning = true;

  const box = document.createElement('div');
  box.dir = 'rtl';
  box.setAttribute('role', 'status');
  box.style.cssText = 'position:fixed;z-index:2147483647;bottom:16px;left:16px;max-width:380px;background:#0b1220;color:#fff;font:15px/1.5 Arial,sans-serif;padding:12px 16px;border-radius:10px;box-shadow:0 4px 24px rgba(0,0,0,.45)';
  const say = (t) => { box.textContent = 'PlanGuard: ' + t; };
  document.body.appendChild(box);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const done = (t) => { say(t); window.__planguardRunning = false; setTimeout(() => box.remove(), 20000); };

  // Open the PlanGuard window now, inside the click, so the browser does not block it.
  const target = window.open(APP_URL + '#mavat-receive', 'planguard-receive');
  if (!target) return done('הדפדפן חסם את חלון PlanGuard. אפשרו חלונות קופצים באתר מבא"ת ולחצו שוב.');

  const text = document.body.innerText;
  const planNumber = ((text.match(/תוכנית\s+([^\n]{1,40})\n/) || [])[1] || '').trim();
  if (!planNumber) return done('לא מצאתי את מספר התוכנית בדף. חכו שהדף ייטען עד הסוף ולחצו שוב.');

  // The binding plan documents: they have a "תחולה" line or are the printed instructions / map.
  const seen = new Set();
  const items = [];
  for (const img of document.querySelectorAll('img[alt="ראה קובץ בפורמט PDF"]')) {
    let row = img;
    for (let i = 0; i < 12 && row; i++) {
      row = row.parentElement;
      if (row && /שם המסמך/.test(row.innerText) && row.innerText.length < 800) break;
    }
    if (!row) continue;
    const t = row.innerText.replace(/\s+/g, ' ').trim();
    const name = ((t.match(/שם המסמך (.*?) (?:תאור המסמך|תחולה|תאריך עריכה)/) || [])[1] || '').trim();
    if (!name || seen.has(t)) continue;
    seen.add(t);
    if (/נדרש ע"י|טופס|הסכם|תצהיר|ייפוי|מכתב|פרוטוקול|התנגדות/.test(t)) continue;
    if (!/תחולה/.test(t) && !/^תדפיס/.test(name)) continue;
    const type = /הוראות/.test(name) ? 'takanon' : /תשריט/.test(name) ? 'tasrit' : 'nispach';
    items.push({ img, name, type });
  }
  const order = { takanon: 0, tasrit: 1, nispach: 2 };
  items.sort((a, b) => order[a.type] - order[b.type]);
  const picked = items.slice(0, MAX_FILES);
  if (!picked.length) return done('לא מצאתי בדף מסמכי תוכנית בפורמט PDF.');

  // Catch the file the page itself makes when a document is clicked, instead of opening a tab for each.
  let last = null;
  const origCreate = URL.createObjectURL;
  const origOpen = window.open;
  const origAClick = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = function (o) { if (o instanceof Blob) last = o; return origCreate.apply(this, arguments); };
  window.open = function (u) { if (String(u).startsWith('blob:')) return null; return origOpen.apply(window, arguments); };
  HTMLAnchorElement.prototype.click = function () { if (String(this.href).startsWith('blob:')) return; return origAClick.apply(this, arguments); };

  const files = [];
  let stopped = '';
  try {
    for (let i = 0; i < picked.length; i++) {
      const it = picked[i];
      say(`מוריד מסמך ${i + 1} מתוך ${picked.length}: ${it.name}`);
      last = null;
      it.img.click();
      const t0 = Date.now();
      while (!last && Date.now() - t0 < 30000) await sleep(300);
      if (!last) { stopped = 'מסמך לא נפתח. אם הופיעה באתר בדיקת "אני לא רובוט", השלימו אותה ולחצו שוב על הכפתור.'; break; }
      const bytes = await last.arrayBuffer();
      const head = new TextDecoder().decode(new Uint8Array(bytes.slice(0, 5)));
      if (head === '%PDF-') files.push({ name: `${planNumber} ${it.name}.pdf`, type: it.type, bytes });
      if (i < picked.length - 1) await sleep(PAUSE_MS);
    }
  } finally {
    URL.createObjectURL = origCreate;
    window.open = origOpen;
    HTMLAnchorElement.prototype.click = origAClick;
  }
  if (!files.length) return done(stopped || 'לא התקבלו קבצי PDF.');

  // Hand the files to the PlanGuard window (only to that exact site), until it confirms.
  say(`שולח ${files.length} מסמכים לכרטיס התוכנית. אם צריך, התחברו בחלון PlanGuard.`);
  let acked = false;
  const onMsg = (e) => { if (e.origin === APP_ORIGIN && e.data && e.data.type === 'planguard-ack') acked = true; };
  window.addEventListener('message', onMsg);
  const t0 = Date.now();
  while (!acked && Date.now() - t0 < 5 * 60 * 1000 && !target.closed) {
    target.postMessage({ type: 'planguard-docs', planNumber, pageUrl: location.href, files }, APP_ORIGIN);
    await sleep(1500);
  }
  window.removeEventListener('message', onMsg);
  done(acked ? `נשלחו ${files.length} מסמכים. ההמשך בחלון PlanGuard.${stopped ? ' ' + stopped : ''}` : 'חלון PlanGuard לא קיבל את המסמכים. לחצו שוב על הכפתור.');
})();
