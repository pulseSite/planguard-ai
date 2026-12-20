-- Latest official publication of the plan (newspapers or Reshumot), as XPLAN reports it.
-- The default list shows plans published on/after the coverage date (objection period may still be open).
alter table public.plans add column if not exists last_publication_date date;
create index if not exists plans_last_publication on public.plans (last_publication_date desc nulls last);

-- Fill from the latest stored version (the scan keeps it current afterwards).
update public.plans p set last_publication_date = v.d
  from (select distinct on (plan_id) plan_id,
               nullif(greatest(coalesce(fields_json->'dates'->>'newspaper_publication', ''), coalesce(fields_json->'dates'->>'gazette_publication', '')), '')::date d
          from public.plan_versions order by plan_id, captured_at desc, id desc) v
 where v.plan_id = p.id and p.last_publication_date is null;
