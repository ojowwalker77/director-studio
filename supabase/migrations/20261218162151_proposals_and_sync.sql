-- Proposals decided in the app, and what the app needs to keep a local cache.

-- Every shared table gets updated_at, so the app can ask only for what changed
-- since it last looked.
alter table public.kinds add column updated_at timestamptz not null default now();
alter table public.files add column updated_at timestamptz not null default now();
alter table public.requests add column updated_at timestamptz not null default now();
alter table public.proposals add column updated_at timestamptz not null default now();
alter table public.proposal_rounds add column updated_at timestamptz not null default now();
alter table public.verdicts add column updated_at timestamptz not null default now();

create function public.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Deleted rows leave a tombstone, so a cache that was offline learns about them.
create table public.tombstones (
  id bigint generated always as identity primary key,
  project text not null,
  tbl text not null,
  key text not null,                 -- the row's key, as the app names it
  at timestamptz not null default now()
);
create index on public.tombstones (project, at);
alter table public.tombstones enable row level security;
grant select on public.tombstones to authenticated;
create policy "members read" on public.tombstones for select to authenticated using (public.is_member(project));

create function public.bury() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.tombstones (project, tbl, key) values (old.project, tg_table_name,
    case tg_table_name
      when 'models' then (to_jsonb(old) ->> 'id')
      when 'kinds' then (to_jsonb(old) ->> 'key')
      when 'requests' then (to_jsonb(old) ->> 'number')
      when 'proposals' then (to_jsonb(old) ->> 'number')
      when 'proposal_rounds' then (to_jsonb(old) ->> 'proposal') || ':' || (to_jsonb(old) ->> 'round')
      else (to_jsonb(old) ->> 'id')
    end);
  return old;
end $$;

do $$
declare t text;
begin
  foreach t in array array['kinds', 'models', 'files', 'requests', 'proposals', 'proposal_rounds', 'verdicts', 'boards', 'board_items', 'docs'] loop
    execute format('create trigger touch before update on public.%I for each row execute function public.touch()', t);
    execute format('create trigger bury after delete on public.%I for each row execute function public.bury()', t);
  end loop;
end $$;

-- Publishing models already sets updated_at itself; touch() keeps it right for
-- every other writer too.

-- Approving now also puts the proposal's first picture on the model as its
-- approved look (a file row pointing at the same stored picture), and the
-- request to ship it carries that file.
create or replace function public.decide(p text, proposal_number int, verdict text, verdict_note text default '')
returns public.proposals
language plpgsql security definer set search_path = '' as $$
declare
  prop public.proposals;
  last public.proposal_rounds;
  who text;
  pic text;
  fid uuid;
  req int;
begin
  if public.role_in(p) is distinct from 'director' then
    raise exception 'Only a director can decide on proposals';
  end if;
  if verdict not in ('approved', 'changes', 'rejected') then
    raise exception 'Unknown verdict %', verdict;
  end if;
  select * into prop from public.proposals where project = p and number = proposal_number for update;
  if not found then raise exception 'No proposal p%', proposal_number; end if;
  if prop.status <> 'pending' then raise exception 'p% is %, not waiting for a verdict', proposal_number, prop.status; end if;
  select * into last from public.proposal_rounds where project = p and proposal = proposal_number order by round desc limit 1;
  select name into who from public.members where project = p and user_id = auth.uid();

  insert into public.verdicts (project, proposal, round, status, note, by_name)
    values (p, proposal_number, coalesce(last.round, 1), verdict, coalesce(verdict_note, ''), coalesce(who, ''));

  if verdict = 'approved' then
    select m into pic from unnest(coalesce(last.media, '{}')) as m
      where lower(m) ~ '\.(png|jpe?g|webp|gif|svg|avif)$' limit 1;
    if pic is not null then
      insert into public.files (project, model, slot, path, name, by_name)
        values (p, prop.model, 'image', pic, 'p' || proposal_number || '-' || regexp_replace(pic, '^.*/', ''), prop.by_name)
        on conflict (path) do update set model = excluded.model
        returning id into fid;
    end if;
    insert into public.requests (project, model, slot, file, note, by_name)
      values (p, prop.model, prop.slot, fid,
        format('Approved proposal p%s (%s). Ship it%s%s', proposal_number, prop.slot,
          case when coalesce(last.change, '') <> '' then ': ' || last.change else '' end,
          case when coalesce(verdict_note, '') <> '' then '. Director: ' || verdict_note else '' end),
        prop.by_name)
      returning number into req;
  end if;

  update public.proposals set status = verdict, request = coalesce(req, request)
    where project = p and number = proposal_number returning * into prop;
  return prop;
end $$;

alter publication supabase_realtime add table public.tombstones;
