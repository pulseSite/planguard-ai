-- Case statuses that follow how a member actually works a case, plus a history of every change.
--
--   active:      new (חדש) → learning (בלימוד) → in_progress (בטיפול)
--                → with_professional (הועבר לעורך דין / בעל מקצוע) → waiting (ממתין לתגובה)
--   monitoring:  monitoring (במעקב בלבד) — nothing to do now, keep watching the plan
--   closed:      handled (טופל), not_relevant (לא רלוונטי)
--
-- Any status can move to any other (a closed case can be reopened). The reason is optional free text.
-- Old values map: open → new, in_review → learning, professional_review → with_professional, closed → handled.
-- Idempotent: safe to run again.

alter table public.cases drop constraint if exists cases_status_check;
update public.cases set status = case status
    when 'open' then 'new'
    when 'in_review' then 'learning'
    when 'professional_review' then 'with_professional'
    when 'closed' then 'handled'
    else status end
  where status in ('open', 'in_review', 'professional_review', 'closed');
alter table public.cases alter column status set default 'new';
alter table public.cases add constraint cases_status_check
  check (status in ('new', 'learning', 'in_progress', 'with_professional', 'waiting', 'monitoring', 'handled', 'not_relevant'));
alter table public.cases add column if not exists status_changed_at timestamptz;
update public.cases set status_changed_at = updated_at where status_changed_at is null;
alter table public.cases alter column status_changed_at set default now();
alter table public.cases alter column status_changed_at set not null;

-- Append-only history: members can read and add rows of their own workspace, never edit or delete them.
create table if not exists public.case_status_changes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  from_status text,                              -- null for the first row of a case
  to_status text not null,
  reason text check (reason is null or length(reason) <= 500),
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);
create index if not exists case_status_changes_case on public.case_status_changes (case_id, changed_at);

alter table public.case_status_changes enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'case_status_changes' and policyname = 'ws_read') then
    create policy ws_read on public.case_status_changes for select to authenticated using (public.is_member(workspace_id));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'case_status_changes' and policyname = 'ws_insert') then
    create policy ws_insert on public.case_status_changes for insert to authenticated
      with check (public.is_member(workspace_id) and changed_by = auth.uid());
  end if;
end $$;
grant select, insert on public.case_status_changes to authenticated;
revoke all on public.case_status_changes from anon;

-- Cases opened before this migration get one starting row so the history is never empty.
insert into public.case_status_changes (case_id, workspace_id, from_status, to_status, reason, changed_by, changed_at)
select k.id, k.workspace_id, null, k.status, 'הסטטוס בעת המעבר לרשימת הסטטוסים החדשה', null, now()
  from public.cases k
 where not exists (select 1 from public.case_status_changes h where h.case_id = k.id);
