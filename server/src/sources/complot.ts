import { SourceUnavailableError, type FetchLike } from './xplan.ts';

/**
 * Local planning committees on the Complot platform publish their planning notices (plan deposits, הקלה,
 * שימוש חורג, approvals) through one public endpoint on handasi.complot.co.il, by committee site id and date range.
 * Public, no login, no CAPTCHA. We read slowly (one committee at a time) and store only public notice metadata:
 * number, date, type, description and the official PDF link. No applicant names are stored.
 * If the service answers with anything other than its results page (e.g. a bot challenge), we stop: no bypass.
 */
export const COMPLOT_BASE = 'https://handasi.complot.co.il/magicscripts/mgrqispi.dll';

export interface LocalNotice {
  kind: 'request' | 'plan';           // building-permit request (הקלה/שימוש חורג...) or a plan
  entityNumber: string;               // request number or plan number as published
  publicationDate: string;            // YYYY-MM-DD (Asia/Jerusalem date as published)
  docType: string | null;             // e.g. "פרסומי הקלה ושימוש חורג", "פרסום הפקדה"
  description: string | null;
  pdfUrl: string | null;              // official notice PDF
}

export const complotUrl = (siteId: number, from: string, to: string) => {
  const d = (iso: string) => { const [y, m, dd] = iso.split('-'); return `${dd}/${m}/${y}`; };
  if (!Number.isInteger(siteId) || siteId <= 0) throw new Error('bad site id');
  return `${COMPLOT_BASE}?appname=cixpa&prgname=GetPubsByDate&siteid=${siteId}&y=0&df=${d(from)}&dt=${d(to)}&arguments=siteid,y,df,dt`;
};

const decode = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

/** Parse the results HTML: one table per section ("פרסומי בקשה", "פרסומי תוכניות"). */
export function parseComplotResults(html: string): LocalNotice[] {
  // The service's own "no results" page (e.g. a committee with nothing in the range): an empty answer, not a block.
  if (/ERR_NO_RESULTS/.test(html) && html.length < 5000) return [];
  if (!/<table/i.test(html) || !/פרסומי/.test(html)) throw new SourceUnavailableError('complot: unexpected response (not a results page)');
  const out: LocalNotice[] = [];
  const sections = html.split(/<h2[^>]*>/i).slice(1);
  for (const sec of sections) {
    const title = decode(sec.slice(0, sec.indexOf('</h2>')));
    const kind: LocalNotice['kind'] = /תוכני/.test(title) ? 'plan' : 'request';
    const body = sec.slice(sec.search(/<tbody/i));
    for (const row of body.split(/<tr[^>]*>/i).slice(1)) {
      const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]!);
      if (cells.length < 4) continue;
      const number = decode(cells[0]!);
      const date = decode(cells[1]!).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (!number || !date || /לא נמצאו/.test(number)) continue;
      const href = (cells[4] ?? '').match(/href="(https:\/\/[^"]+)"/i)?.[1] ?? null;
      out.push({
        kind, entityNumber: number.slice(0, 80), publicationDate: `${date[3]}-${date[2]}-${date[1]}`,
        docType: decode(cells[2]!) || null, description: decode(cells[3]!) || null,
        pdfUrl: href && /^https:\/\/[\w.-]+\.(gis-net\.co\.il|complot\.co\.il)\//.test(href) ? href : null,
      });
    }
  }
  return out;
}

export async function fetchComplotNotices(siteId: number, from: string, to: string, fetchImpl: FetchLike = fetch): Promise<LocalNotice[]> {
  let res: Response;
  try {
    res = await fetchImpl(complotUrl(siteId, from, to), { headers: { 'User-Agent': 'PlanGuard-AI/0.1 (planning research tool)' }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    // Network-level failure (refused, reset, TLS, timeout, possibly a block of non-Israeli addresses): stop, don't retry.
    const cause = (e as { cause?: { code?: string; message?: string } })?.cause;
    throw new SourceUnavailableError(`complot: unreachable from the server (${cause?.code ?? cause?.message ?? (e instanceof Error ? e.name + ': ' + e.message : String(e))})`);
  }
  if (res.status === 403 || res.status === 429 || res.status === 503) throw new SourceUnavailableError(`complot: HTTP ${res.status} (blocked or rate limited; not retried)`);
  if (!res.ok) throw new SourceUnavailableError(`complot: HTTP ${res.status}`);
  return parseComplotResults(await res.text());
}
