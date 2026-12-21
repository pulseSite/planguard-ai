-- Early warning before deposit, objection stage, "what else applies here", declared urban renewal complexes,
-- objections the members know were filed. Idempotent: safe to run again.

-- 1. Two new event types, from XPLAN's own stage fields:
--    deposit_approaching: the committee decided to deposit, the plan is fulfilling the conditions (station "במילוי תנאים להפקדה").
--    objections_stage:    the plan reached the stage of deciding on objections (station "הכרעה בהתנגדויות / אישור" or
--                         stage "רישום התנגדויות לפי 106ב'"). It says the stage was reached, not that anyone objected.
alter table public.events drop constraint if exists events_event_type_check;
alter table public.events add constraint events_event_type_check check (event_type in (
  'plan_new', 'status_changed', 'deposited', 'approved', 'objection_deadline_published',
  'quantities_changed', 'geometry_changed', 'document_new', 'deposit_approaching', 'objections_stage'));

-- 2. What else applies at the plan's location, from other public layers of the Planning Administration's map service
--    (same service and licence as XPLAN). One cached answer per plan; read again after two weeks or when the boundary changes.
create table if not exists public.plan_context (
  plan_id bigint primary key references public.plans(id) on delete cascade,
  geometry_hash text,                            -- plans.current geometry the answer was computed for
  checked_at timestamptz not null default now(),
  items jsonb not null default '[]'::jsonb,      -- [{key,label,relation,count,names[],source_url}]
  errors jsonb not null default '[]'::jsonb      -- layers that did not answer: [{key,label,message}]
);
alter table public.plan_context enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'plan_context' and policyname = 'member_read') then
    create policy member_read on public.plan_context for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.plan_context to authenticated;
revoke all on public.plan_context from anon;

-- 3. Declared urban renewal complexes (Ministry of Construction and Housing, data.gov.il, open licence).
--    No geometry in the open table: complexes are linked to plans by plan number and listed by city.
create table if not exists public.renewal_complexes (
  complex_no integer primary key,                -- MisparMitham
  city text,
  city_code integer,
  name text,
  units_existing integer,
  units_added integer,
  units_proposed integer,
  declared_on date,
  plan_number text,
  plan_url text check (plan_url is null or plan_url ~ '^https://'),
  map_url text check (map_url is null or map_url ~ '^https://'),
  track text,                                    -- מסלול: רשויות / מיסוי / טרם הוכרז
  status text,                                   -- as published, e.g. "תכנון סטטוטורי"
  in_execution boolean,
  source_url text not null,
  fetched_at timestamptz not null default now(),
  is_fixture boolean not null default false
);
-- Plan number without spaces (the two sources space it differently). A stored column, not an expression index, so the
-- match can use an index under row-level security.
alter table public.renewal_complexes add column if not exists plan_key text generated always as (regexp_replace(plan_number, '\s', '', 'g')) stored;
create index if not exists renewal_complexes_plan on public.renewal_complexes (plan_key);
create index if not exists renewal_complexes_city on public.renewal_complexes (city);
alter table public.plans add column if not exists plan_key text generated always as (regexp_replace(plan_number, '\s', '', 'g')) stored;
create index if not exists plans_plan_key on public.plans (plan_key);
alter table public.renewal_complexes enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'renewal_complexes' and policyname = 'member_read') then
    create policy member_read on public.renewal_complexes for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.renewal_complexes to authenticated;
revoke all on public.renewal_complexes from anon;

insert into public.sources (id, name, kind, base_url, license, attribution, coverage_note)
values ('renewal', 'מתחמי התחדשות עירונית מוכרזים', 'api',
        'https://data.gov.il/dataset/urban_renewal', 'מידע פתוח (data.gov.il)', 'משרד הבינוי והשיכון, הרשות הממשלתית להתחדשות עירונית',
        'מתחמים שהוכרזו במסלול רשויות או מיסוי. אין גבולות במפה במאגר הפתוח; המתחם מקושר לתוכנית לפי מספר התוכנית.')
on conflict (id) do nothing;

-- 4. Objections the members know were filed: their own, or one by another party that they saw published.
--    No personal details: who filed is a short public label ("אנחנו", "ועד שכונה", "גורם אחר"), never a private person's name.
create table if not exists public.case_objections (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  filed_by text not null check (filed_by in ('us', 'other')),
  filer_label text check (filer_label is null or length(filer_label) <= 120),
  filed_on date,
  source_url text check (source_url is null or source_url ~ '^https://'),
  note text check (note is null or length(note) <= 1000),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists case_objections_case on public.case_objections (case_id, created_at);
alter table public.case_objections enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'case_objections' and policyname = 'ws_all') then
    create policy ws_all on public.case_objections for all to authenticated
      using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
  end if;
end $$;
grant select, insert, update, delete on public.case_objections to authenticated;
revoke all on public.case_objections from anon;
