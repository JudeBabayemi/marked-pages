-- Marked pages: run this once in Supabase (SQL Editor, New query, paste, Run).
-- It makes one table for your library and one private folder for your PDFs. Each account can only reach its own.

create sequence if not exists public.docs_seq;
create table if not exists public.docs (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  path text not null,
  data jsonb not null default '{}',
  deleted boolean not null default false,
  seq bigint not null default nextval('public.docs_seq'),
  primary key (user_id, path)
);
create index if not exists docs_changes on public.docs (user_id, seq);
alter table public.docs enable row level security;
drop policy if exists "own library" on public.docs;
create policy "own library" on public.docs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.docs from anon;
grant select, insert, update, delete on public.docs to authenticated;
grant usage on sequence public.docs_seq to authenticated;

-- Joins two versions of a record, field by field, so two devices never wipe out each other's changes.
create or replace function public.merge_docs(a jsonb, b jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare r jsonb := a; k text; v jsonb;
begin
  if jsonb_typeof(a) is distinct from 'object' or jsonb_typeof(b) is distinct from 'object' then return b; end if;
  for k, v in select * from jsonb_each(b) loop
    r := jsonb_set(r, array[k], case when a ? k then public.merge_docs(a -> k, v) else v end);
  end loop;
  return r;
end $$;

-- Saves a list of changes: {path, op, data}, where op is set, patch or del.
create or replace function public.push_docs(changes jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare c jsonb; me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  for c in select * from jsonb_array_elements(changes) loop
    if c ->> 'op' = 'del' then
      update public.docs set deleted = true, data = '{}', seq = nextval('public.docs_seq') where user_id = me and path = c ->> 'path';
    else
      insert into public.docs as d (user_id, path, data) values (me, c ->> 'path', c -> 'data')
      on conflict (user_id, path) do update set
        data = case when d.deleted and c ->> 'op' = 'patch' then d.data else public.merge_docs(d.data, excluded.data) end,
        deleted = d.deleted and c ->> 'op' = 'patch',
        seq = nextval('public.docs_seq');
    end if;
  end loop;
end $$;
revoke all on function public.push_docs(jsonb) from public, anon;
grant execute on function public.push_docs(jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdfs', 'pdfs', false, 52428800, array['application/pdf']) on conflict (id) do nothing;
drop policy if exists "own pdfs" on storage.objects;
create policy "own pdfs" on storage.objects for all to authenticated
  using (bucket_id = 'pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'pdfs' and (storage.foldername(name))[1] = (select auth.uid())::text);
