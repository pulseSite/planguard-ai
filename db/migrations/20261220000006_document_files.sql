-- Plan documents (תקנון / תשריט PDF) uploaded by members, kept in the database so they can be downloaded
-- and analyzed without visiting the source site. Read only through the API (members only).
create table if not exists public.document_files (
  document_id bigint primary key references public.documents(id) on delete cascade,
  file_name text not null,
  content bytea not null,
  uploaded_by uuid references auth.users(id),
  uploaded_at timestamptz not null default now()
);
alter table public.document_files enable row level security;
revoke all on public.document_files from anon, authenticated;
