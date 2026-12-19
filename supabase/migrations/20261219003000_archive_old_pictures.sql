-- The game's look is being redone, so every picture and clip on a model now
-- shows the old look. They move off the models into files_archive: the models,
-- their props, notes, requests, sounds and docs stay as they are, and the
-- stored files stay in the bucket, so any of them can be put back.
-- Boards, proposals and verdicts are left alone.

create table if not exists public.files_archive (
  like public.files including defaults,
  archived_at timestamptz not null default now(),
  why text not null default ''
);
alter table public.files_archive add primary key (id);
alter table public.files_archive enable row level security;
grant select on public.files_archive to authenticated;
create policy "members read" on public.files_archive for select to authenticated
  using (public.is_member(project));

insert into public.files_archive
  select f.*, now(), 'Old look, archived when the look moved to the new style (2026-12-19)'
  from public.files f where f.slot = 'image';

delete from public.files where slot = 'image';
