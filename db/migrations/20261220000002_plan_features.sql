-- What each plan itself sets out, from XPLAN's per-plan layers (public data, CC-BY via data.gov.il):
-- land designations (layer 4) and the plan's own marked entities: points (0), lines (2), polygons (3),
-- e.g. "מבנה להריסה", "דרך לביטול", "עץ לעקירה", "אתר עתיקות", "זיקת הנאה".
-- These are the plan's statements, not findings of harm. The UI words them as "השפעה אפשרית".
create table if not exists public.plan_features (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  layer text not null check (layer in ('landuse', 'entity_point', 'entity_line', 'entity_polygon')),
  source_objectid bigint not null,
  mavat_code text,
  mavat_name text,
  cell_num text,                              -- תא שטח (land-use cells)
  legal_area_dunam numeric,                   -- registered area, as published
  computed_area_m2 numeric,                   -- from our geometry (EPSG:2039)
  geom geometry(Geometry, 4326),
  geom_itm geometry(Geometry, 2039),
  source_layer_url text not null,
  source_updated_at date,
  captured_at timestamptz not null default now(),
  unique (plan_id, layer, source_objectid)
);
create index if not exists plan_features_plan on public.plan_features (plan_id, layer);
create index if not exists plan_features_geom on public.plan_features using gist (geom);

alter table public.plan_features enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'plan_features' and policyname = 'member_read') then
    create policy member_read on public.plan_features for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.plan_features to authenticated;
revoke all on public.plan_features from anon;

-- Per-plan bookkeeping: when the plan's layers were last read, so the worker reads each version once.
alter table public.plans add column if not exists features_hash text;
alter table public.plans add column if not exists features_checked_at timestamptz;
