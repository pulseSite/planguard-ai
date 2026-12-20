import { describe, expect, it } from 'vitest';
import { buildLayerQueryUrl } from '../src/sources/xplan.ts';

describe('XPLAN per-plan layer queries', () => {
  it('reads land uses with area fields and filters entities for drafting noise', () => {
    const lu = new URL(buildLayerQueryUrl(4, { sinceDate: '2026-10-20', offset: 0 }));
    expect(lu.pathname.endsWith('/MapServer/4/query')).toBe(true);
    expect(lu.searchParams.get('outFields')).toContain('legal_area');
    expect(lu.searchParams.get('where')).toBe("last_update_date >= DATE '2026-10-20'");
    const ent = new URL(buildLayerQueryUrl(2, { sinceDate: '2026-10-20', offset: 500 }));
    expect(ent.searchParams.get('outFields')).not.toContain('legal_area');
    expect(ent.searchParams.get('where')).toContain("not in ('מידות - קו'");
    expect(ent.searchParams.get('resultOffset')).toBe('500');
  });
  it('rejects bad dates and unsafe plan numbers', () => {
    expect(() => buildLayerQueryUrl(4, { sinceDate: "2026-10-20' or 1=1", offset: 0 })).toThrow();
    const u = new URL(buildLayerQueryUrl(4, { planNumbers: ["101-1'; drop", '101-0001234'], offset: 0 }));
    expect(u.searchParams.get('where')).toBe("pl_number in ('101-0001234')");
  });
});
