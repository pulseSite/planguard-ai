-- PlanGuard AI — core schema. Supabase-compatible (PostgreSQL 15+ with PostGIS).
-- All timestamps are timestamptz (stored UTC); the UI renders Asia/Jerusalem.
-- Public planning data (sources, plans, events...) is separated from private
-- workspace data (cases, contacts, watchlists). RLS is deny-by-default on all.

create extension if not exists postgis;
create extension if not exists pgcrypto;

-- ───────────────────────────── Workspaces & membership ─────────────────────
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create table public.memberships (
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (user_id, workspace_id)
);

-- Is the current JWT user an active member of the workspace (or of any, when null)?
create or replace function public.is_member(ws uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = auth.uid() and m.active
      and (ws is null or m.workspace_id = ws)
  )
$$;
revoke all on function public.is_member(uuid) from public;
grant execute on function public.is_member(uuid) to authenticated;

-- ───────────────────────────── Sources & scan bookkeeping ──────────────────
create table public.sources (
  id text primary key check (id ~ '^[a-z0-9_]+$'),
  name text not null,
  kind text not null check (kind in ('arcgis', 'html', 'api', 'file')),
  base_url text not null,
  license text not null,
  attribution text not null,
  coverage_note text not null,
  enabled boolean not null default true
);

create table public.scan_runs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.sources(id),
  run_key text not null unique,                 -- deterministic: source + local date + trigger
  trigger text not null check (trigger in ('schedule', 'manual', 'backfill', 'test')),
  status text not null check (status in ('running', 'succeeded', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  cursor_from text,
  cursor_to text,
  items_seen int not null default 0,
  items_new int not null default 0,
  items_changed int not null default 0,
  items_unchanged int not null default 0,
  events_created int not null default 0,
  duplicates_skipped int not null default 0,
  errors jsonb not null default '[]'::jsonb
);
create index scan_runs_source_started on public.scan_runs (source_id, started_at desc);

create table public.source_cursors (
  source_id text primary key references public.sources(id),
  cursor_value text,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_error text
);

-- ───────────────────────────── Plans & versions ─────────────────────────────
create table public.plans (
  id bigint generated always as identity primary key,
  source_id text not null references public.sources(id),
  plan_number text not null,
  external_id text,                              -- e.g. XPLAN mp_id
  name text,
  district text,
  municipality text,
  committee text,
  status text,                                   -- source's status description, verbatim
  stage text,                                    -- source's short stage, verbatim
  authority_level text,
  objectives text,
  official_url text check (official_url is null or official_url ~ '^https://'),
  area_dunam numeric,
  geom geometry(MultiPolygon, 4326),             -- display (WGS84)
  geom_itm geometry(MultiPolygon, 2039),         -- measurement (Israeli TM Grid, metres)
  geom_quality text check (geom_quality in ('source', 'repaired', 'missing')),
  source_updated_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  current_hash text not null,
  is_fixture boolean not null default false,     -- true only for labelled test data
  unique (source_id, plan_number)
);
create index plans_geom_gix on public.plans using gist (geom);
create index plans_geom_itm_gix on public.plans using gist (geom_itm);
create index plans_district on public.plans (district);
create index plans_municipality on public.plans (municipality);
create index plans_updated on public.plans (source_updated_at desc);
create index plans_number_trgm on public.plans (plan_number text_pattern_ops);

create table public.plan_versions (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  source_id text not null references public.sources(id),
  scan_run_id uuid references public.scan_runs(id),
  captured_at timestamptz not null default now(),
  canonical_hash text not null,
  raw_reference text not null,                   -- query URL that returned this record
  fields_json jsonb not null,
  unique (plan_id, canonical_hash)
);

-- ───────────────────────────── Events & alerts ──────────────────────────────
create table public.events (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  source_id text not null references public.sources(id),
  scan_run_id uuid references public.scan_runs(id),
  event_type text not null check (event_type in (
    'plan_new', 'status_changed', 'deposited', 'approved', 'objection_deadline_published',
    'quantities_changed', 'geometry_changed', 'document_new')),
  dedupe_key text not null unique,
  title text not null,
  detail jsonb not null default '{}'::jsonb,
  source_date timestamptz,                       -- date stated by the source (e.g. publication)
  detected_at timestamptz not null default now(),
  significance text not null check (significance in ('high', 'medium', 'low'))
);
create index events_detected on public.events (detected_at desc);
create index events_plan on public.events (plan_id);

create table public.alerts (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  event_id bigint not null references public.events(id) on delete cascade,
  watchlist_id uuid,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id),
  unique (workspace_id, event_id)
);

-- ───────────────────────────── Deadlines ────────────────────────────────────
create table public.objection_deadlines (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  publication_date date,
  deadline date,
  source_field text not null,                    -- which source field the value came from
  source_url text,
  verification_state text not null default 'needs_verification'
    check (verification_state in ('needs_verification', 'verified', 'conflict')),
  verified_by uuid references auth.users(id),
  checked_at timestamptz not null default now(),
  unique (plan_id, source_field, deadline)
);

-- ───────────────────────────── Documents & evidence ─────────────────────────
create table public.documents (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  official_url text not null check (official_url ~ '^https://'),
  doc_type text not null check (doc_type in ('takanon', 'tasrit', 'nispach', 'protocol', 'publication', 'other')),
  version_hash text,
  published_at timestamptz,
  storage_path text,                             -- null = link only (not stored)
  mime_type text,
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  extraction_status text not null default 'pending'
    check (extraction_status in ('pending', 'extracted', 'failed', 'not_allowed', 'link_only')),
  extraction_error text,
  created_at timestamptz not null default now(),
  unique (plan_id, official_url, version_hash)
);

create table public.extracted_facts (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  field text not null,
  state text not null check (state in ('approved', 'proposed', 'delta', 'unknown')),
  value text,
  unit text,
  confidence text not null check (confidence in ('source_field', 'extracted_high', 'extracted_low', 'missing')),
  source_document_id bigint references public.documents(id),
  source_field text,                             -- when the fact comes straight from a data field
  page_or_section text,
  explanation text,
  extracted_at timestamptz not null default now(),
  check (source_document_id is not null or source_field is not null)
);
create index extracted_facts_plan on public.extracted_facts (plan_id);

-- ───────────────────────────── Spatial context ──────────────────────────────
create table public.spatial_buildings (
  id bigint generated always as identity primary key,
  source_id text not null references public.sources(id),
  building_ref text not null,
  geom geometry(MultiPolygon, 4326) not null,
  geom_itm geometry(MultiPolygon, 2039) not null,
  public_address text,
  parcel_reference text,
  building_type text not null default 'unknown',
  source_timestamp timestamptz,
  unique (source_id, building_ref)
);
create index spatial_buildings_gix on public.spatial_buildings using gist (geom_itm);

create table public.impact_candidates (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  building_id bigint not null references public.spatial_buildings(id) on delete cascade,
  distance_m numeric not null check (distance_m >= 0),
  band_m int not null check (band_m > 0),
  overlaps_plan boolean not null,
  factors_json jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now(),
  review_state text not null default 'unreviewed'
    check (review_state in ('unreviewed', 'relevant', 'not_relevant')),
  unique (plan_id, building_id)
);

-- ───────────────────────────── Private workspace data ───────────────────────
create table public.watchlists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  rules jsonb not null,                          -- {districts:[], municipalities:[], event_types:[], bbox:[...]}
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.alerts
  add constraint alerts_watchlist_fk foreign key (watchlist_id) references public.watchlists(id) on delete set null;

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  plan_id bigint not null references public.plans(id),
  title text not null check (length(title) between 1 and 200),
  status text not null default 'open' check (status in ('open', 'in_review', 'professional_review', 'closed')),
  owner_user_id uuid references auth.users(id),
  professional_review_due date,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cases_ws on public.cases (workspace_id);

create table public.case_tasks (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  due_date date,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.case_notes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null default 'note' check (kind in ('note', 'call', 'meeting', 'draft_letter')),
  body text not null,
  author uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

-- Only public business contacts, public representative channels, or people who consented.
create table public.case_contacts (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  contact_kind text not null check (contact_kind in ('public_business', 'public_representative_channel', 'consented_person')),
  name text not null,
  channel text not null,
  public_source_url text,
  consent_record_id uuid,
  created_at timestamptz not null default now(),
  check (contact_kind <> 'consented_person' or consent_record_id is not null),
  check (contact_kind = 'consented_person' or public_source_url is not null)
);

create table public.consent_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  subject_name text not null,
  purpose text not null,
  given_at timestamptz not null,
  method text not null,
  retention_until date,
  revoked_at timestamptz
);
alter table public.case_contacts
  add constraint case_contacts_consent_fk foreign key (consent_record_id) references public.consent_records(id);

create table public.audit_events (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces(id) on delete cascade,
  actor uuid,
  action text not null,
  object_ref text not null,
  at timestamptz not null default now()
);

-- ───────────────────────────── RLS ──────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'workspaces','profiles','memberships','sources','scan_runs','source_cursors','plans','plan_versions',
    'events','alerts','objection_deadlines','documents','extracted_facts','spatial_buildings',
    'impact_candidates','watchlists','cases','case_tasks','case_notes','case_contacts',
    'consent_records','audit_events']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- RLS is enabled but not forced: the table owner (the worker's service connection) is exempt,
-- end users always run as role `authenticated` and are fully subject to RLS.
-- Public planning data: read-only for active members of any workspace. Only the
-- worker (service_role, bypasses RLS) writes it; no insert/update policies exist.
do $$
declare t text;
begin
  foreach t in array array[
    'sources','scan_runs','source_cursors','plans','plan_versions','events','objection_deadlines',
    'documents','extracted_facts','spatial_buildings','impact_candidates']
  loop
    execute format('create policy member_read on public.%I for select to authenticated using (public.is_member())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Workspace-scoped private data.
create policy ws_read on public.workspaces for select to authenticated using (public.is_member(id));
create policy own_profile on public.profiles for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_memberships on public.memberships for select to authenticated using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['alerts','watchlists','cases','case_tasks','case_notes','case_contacts','consent_records']
  loop
    execute format(
      'create policy ws_all on public.%I for all to authenticated using (public.is_member(workspace_id)) with check (public.is_member(workspace_id))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

create policy audit_read on public.audit_events for select to authenticated using (public.is_member(workspace_id));
create policy audit_insert on public.audit_events for insert to authenticated with check (public.is_member(workspace_id) and actor = auth.uid());
grant select, insert on public.audit_events to authenticated;
grant select on public.workspaces, public.memberships to authenticated;
grant select, insert, update on public.profiles to authenticated;
grant usage on all sequences in schema public to authenticated;

-- anon gets nothing.
revoke all on all tables in schema public from anon;

-- ───────────────────────────── Seed: sources registry ───────────────────────
insert into public.sources (id, name, kind, base_url, license, attribution, coverage_note) values
  ('xplan', 'XPLAN — קווים כחולים, תכניות מקוונות', 'arcgis',
   'https://ags.iplan.gov.il/arcgisiplan/rest/services/PlanningPublic/Xplan/MapServer/1',
   'CC-BY (data.gov.il, מינהל התכנון)', 'מקור: מינהל התכנון, XPLAN',
   'תכניות שהוגשו במערכת המקוונת מ-2011 והלאה. הסטטוס מדויק לתכניות בסמכות מחוזית וארצית; תכניות בסמכות מקומית מוצגות אך הסטטוס שלהן אינו בהכרח עדכני.');
