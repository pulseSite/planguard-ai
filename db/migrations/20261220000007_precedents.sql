-- Precedent library: published Israeli planning decisions (courts, appeals committees, district committees)
-- in which objections or appeals against a plan or permit succeeded, partly succeeded, or (as counter-examples) failed.
-- Legal research support for professional review, never legal advice. Public sources only; no personal data about
-- private parties (titles are descriptive; objector_type is a type, never a name).
-- `outcome` is the result for the side that opposed the plan or permit.
create table if not exists public.precedents (
  id bigint generated always as identity primary key,
  slug text not null unique,                    -- stable key: seed files upsert by it
  title text not null,
  court text not null,                          -- court or committee, in Hebrew
  forum_level text not null check (forum_level in ('supreme', 'district_court', 'appeals_committee', 'district_committee', 'national_council', 'local_committee')),
  decision_type text not null check (decision_type in ('plan', 'permit')),
  decision_date date,                           -- null when the source does not give it; see date_note
  date_note text,
  case_number text,
  official_url text,                            -- the decision itself on an official site, when we have it
  source_url text not null,                     -- where the facts below were read
  extra_sources text[] not null default '{}',
  source_kind text not null check (source_kind in ('official', 'municipal', 'press', 'ngo')),
  verification text not null check (verification in ('official_text', 'secondary_report')),
  verification_note text,
  plan_ref text,
  place text,
  plan_type text,
  objector_type text,
  outcome text not null check (outcome in ('accepted', 'partially', 'rejected')),
  categories text[] not null check (categories <@ array['צפיפות ובינוי', 'שטחים ציבוריים', 'תנועה וחניה', 'הריסה ופינוי', 'סביבה ועצים',
                                                          'שימור ומורשת', 'תשתיות ומפגעים', 'זכויות ושווי', 'הליך ופרסום', 'אחר']::text[]
                                        and cardinality(categories) > 0),
  tags text[] not null default '{}',
  summary_he text not null,
  holding_he text not null,
  questions_he text[] not null default '{}',    -- questions worth asking about a plan that resembles this case
  search_text text not null default '',         -- lower-cased concatenation used for matching (set by the loader)
  is_fixture boolean not null default false,
  captured_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (official_url is null or official_url ~ '^https://'),
  check (source_url ~ '^https://')
);
create index if not exists precedents_categories on public.precedents using gin (categories);

alter table public.precedents enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'precedents' and policyname = 'member_read') then
    create policy member_read on public.precedents for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.precedents to authenticated;
revoke all on public.precedents from anon;
