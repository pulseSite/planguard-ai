import { describe, expect, it } from 'vitest';
import { complotUrl, parseComplotResults } from '../src/sources/complot.ts';
import { SourceUnavailableError } from '../src/sources/xplan.ts';

const html = `<script>$.getScript('x.js');</script><div><div>
<h2 class="center-text" translatable-text>פרסומי בקשה</h2><table class="table" id="bk-results-table"><thead><tr><th>מספר בקשה</th><th>תאריך פרסום</th><th>סוג מסמך</th><th>תאור מסמך</th><th>הורדה</th></tr></thead>
<tbody><tr><td><a href="javascript:getRequest(20231354)">20231354</a></td><td>08/12/2026</td><td class="hidden-on-mobile">פרסומי הקלה ושימוש חורג</td><td>פרסומים</td>
<td class="center-text"><a href="https://archive.gis-net.co.il/Aloneem/Pirsumim/779/527e73f5.pdf" target="_blank"><span></span></a></td></tr></tbody></table>
<h2>פרסומי תוכניות</h2><table><thead><tr><th>מספר תוכנית</th></tr></thead><tbody><tr><td>לא נמצאו נתונים</td><td></td><td></td><td></td><td></td></tr>
<tr><td>305-1234567</td><td>01/12/2026</td><td>פרסום הפקדה</td><td>הודעה בדבר הפקדת תכנית</td><td><a href="http://evil.example/x.pdf">x</a></td></tr></tbody></table></div></div>`;

describe('Complot local notices', () => {
  it('parses request and plan notices, keeps only official https PDF links', () => {
    const r = parseComplotResults(html);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ kind: 'request', entityNumber: '20231354', publicationDate: '2026-12-08', docType: 'פרסומי הקלה ושימוש חורג' });
    expect(r[0]!.pdfUrl).toMatch(/^https:\/\/archive\.gis-net\.co\.il\//);
    expect(r[1]).toMatchObject({ kind: 'plan', entityNumber: '305-1234567', publicationDate: '2026-12-01', pdfUrl: null });
  });
  it('treats a non-results page (e.g. a bot challenge) as unavailable', () => {
    expect(() => parseComplotResults('<html><title>Just a moment...</title></html>')).toThrow(SourceUnavailableError);
  });
  it("reads the service's no-results page as an empty answer", () => {
    expect(parseComplotResults('<div>מצטערים, לא אותרו תוצאות התואמות את מאפייני החיפוש שהוגדרו. ERR_NO_RESULTS</div>')).toEqual([]);
  });
  it('builds the date-range URL in the service format', () => {
    expect(complotUrl(27, '2026-12-01', '2026-12-20')).toContain('siteid=27&y=0&df=01/12/2026&dt=20/12/2026');
  });
});
