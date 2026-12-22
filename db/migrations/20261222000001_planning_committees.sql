-- Every local and regional planning committee in Israel (planning areas, as the national plans database names them),
-- with the system each one publishes its own notices through. Used for the coverage screen, so a missing
-- committee is visible as a gap and never silent. Public data only.
create table if not exists public.planning_committees (
  id bigint generated always as identity primary key,
  name text not null,
  district text not null,
  xplan_plans int not null default 0,           -- plans of this planning area in the national database (all years)
  platform text not null default 'unknown' check (platform in ('complot', 'bartech', 'own', 'none', 'unknown')),
  platform_note text,                           -- plain Hebrew: where its notices are published, and why closed if closed
  site_url text check (site_url is null or site_url ~ '^https://'),
  complot_folders text[] not null default '{}', -- folder names in the shared Complot notices that belong to this committee
  source_url text not null,
  captured_at timestamptz not null default now(),
  unique (name, district)
);
alter table public.planning_committees enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'planning_committees' and policyname = 'member_read') then
    create policy member_read on public.planning_committees for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.planning_committees to authenticated;
