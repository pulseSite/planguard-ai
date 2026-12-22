import { withService } from '../lib/db.ts';
import { lawTags, LAW_RULES_VERSION, type TopicPlan } from '../ai/lawTopics.ts';

const KEY = `p.current_hash || ':' || coalesce(p.features_hash, '') || ':${LAW_RULES_VERSION}'`;
const BATCH = 500;

/**
 * Mark plans by the sections of the law their own data points at. Only plans whose content, land uses or the rules
 * changed since they were last marked are read, so running it after every scan is cheap.
 */
export async function tagPlans(opts: { log?: (m: string) => void } = {}): Promise<{ checked: number; tagged: number }> {
  let checked = 0, tagged = 0;
  for (;;) {
    const n = await withService(async (c) => {
      const r = await c.query<TopicPlan & { id: string; key: string }>(
        `select p.id, ${KEY} as key, p.name, p.objectives, p.status, p.stage,
                v.d->>'gazette_publication' as gazette, v.d->>'approval_discussion' as approval_discussion,
                array(select distinct f.mavat_name from plan_features f where f.plan_id = p.id and f.layer = 'landuse' and f.mavat_name is not null) as land_uses
           from plans p
           left join lateral (select fields_json->'dates' as d from plan_versions where plan_id = p.id order by captured_at desc, id desc limit 1) v on true
          where p.law_tags_key is distinct from ${KEY} order by p.id limit ${BATCH}`);
      if (!r.rows.length) return 0;
      const rows = r.rows.map((p) => ({ id: p.id, key: p.key, tags: lawTags(p) }));
      tagged += rows.filter((x) => Object.keys(x.tags).length).length;
      await c.query(`update plans p set law_tags = x.tags, law_tags_key = x.key
                       from jsonb_to_recordset($1::jsonb) as x(id bigint, key text, tags jsonb) where p.id = x.id`, [JSON.stringify(rows)]);
      return rows.length;
    });
    checked += n;
    if (n < BATCH) break;
  }
  if (checked) opts.log?.(`law sections: ${checked} plans checked, ${tagged} marked`);
  return { checked, tagged };
}
