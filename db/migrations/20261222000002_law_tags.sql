-- Sections of the Planning and Building Law that a plan's own data points at, marked by every scan
-- (server/src/ai/lawTopics.ts). A mark is something to verify, never a finding that the section applies.
alter table public.plans
  add column if not exists law_tags jsonb not null default '{}'::jsonb,
  add column if not exists law_tags_key text;   -- plan content + land uses + rules version the marks were made from
