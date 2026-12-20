-- AI-drafted "possible objection points" per plan. A draft for professional review, never a verified finding.
-- One row per run; the latest succeeded row for the plan's current input is what the UI shows.
create table if not exists public.plan_ai_analyses (
  id bigint generated always as identity primary key,
  plan_id bigint not null references public.plans(id) on delete cascade,
  input_hash text not null,                     -- hash of the exact data sent; a new hash means re-analysis
  model text not null,                          -- model requested
  served_model text,                            -- model that answered (may differ when a fallback ran)
  status text not null check (status in ('succeeded', 'failed', 'refused')),
  result jsonb,                                 -- structured output (points, each with evidence references)
  input_summary jsonb,                          -- which sources/fields were given to the model
  usage jsonb,
  cost_usd numeric(10, 4),
  error text,
  trigger text not null default 'auto' check (trigger in ('auto', 'manual')),
  created_at timestamptz not null default now()
);
create index if not exists plan_ai_analyses_plan on public.plan_ai_analyses (plan_id, created_at desc);
create index if not exists plan_ai_analyses_month on public.plan_ai_analyses (created_at);

alter table public.plan_ai_analyses enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'plan_ai_analyses' and policyname = 'member_read') then
    create policy member_read on public.plan_ai_analyses for select to authenticated using (public.is_member());
  end if;
end $$;
grant select on public.plan_ai_analyses to authenticated;
revoke all on public.plan_ai_analyses from anon;
