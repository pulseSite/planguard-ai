-- Local planning committees' own notices (Complot platform): plan deposits, הקלה, שימוש חורג, approvals.
-- Public notice metadata only (number, date, type, description, official PDF link). No applicant names.
create table if not exists public.local_committees (
  id bigint generated always as identity primary key,
  platform text not null check (platform in ('complot')),
  site_id int not null,
  folder text,                                  -- committee folder name seen in official PDF links (e.g. "RamatGan")
  name text,                                    -- Hebrew committee name when known
  active boolean not null default true,
  last_checked_at timestamptz,
  last_status text,                             -- ok / empty / blocked / error
  last_error text,
  unique (platform, site_id)
);

create table if not exists public.local_notices (
  id bigint generated always as identity primary key,
  committee_id bigint not null references public.local_committees(id) on delete cascade,
  kind text not null check (kind in ('request', 'plan')),
  entity_number text not null,
  publication_date date not null,
  doc_type text,
  description text,
  pdf_url text check (pdf_url is null or pdf_url ~ '^https://'),
  plan_id bigint references public.plans(id) on delete set null,  -- when the notice names a plan we hold
  source_url text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (committee_id, kind, entity_number, publication_date, pdf_url)
);
create index if not exists local_notices_date on public.local_notices (publication_date desc);

alter table public.local_committees enable row level security;
alter table public.local_notices enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'local_committees' and policyname = 'member_read') then
    create policy member_read on public.local_committees for select to authenticated using (public.is_member());
  end if;
  if not exists (select 1 from pg_policies where tablename = 'local_notices' and policyname = 'member_read') then
    create policy member_read on public.local_notices for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.local_committees, public.local_notices to authenticated;
revoke all on public.local_committees, public.local_notices from anon;

-- Known Complot committees (site id → PDF folder), found by reading their public notice pages.
insert into public.local_committees (platform, site_id, folder, name) values
  ('complot', 1, 'Amakim', 'עמקים'), ('complot', 2, 'Maale-Naftali', 'מעלה נפתלי'), ('complot', 3, 'RamatGan', 'רמת גן'),
  ('complot', 5, 'Modiin_ilit', 'מודיעין עילית'), ('complot', 7, 'Hevel_Eilot', 'חבל אילות'), ('complot', 8, 'Migdal_Haemek', 'מגדל העמק'),
  ('complot', 27, 'Aloneem', 'גבעות אלונים')
on conflict (platform, site_id) do nothing;
