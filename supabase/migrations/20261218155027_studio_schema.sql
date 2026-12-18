-- Studio's shared data. One Supabase project serves every game directed in
-- Studio: each row belongs to a project (one game), and people see only the
-- projects they are members of.
--
-- Agents write through the Supabase MCP, which acts as the database owner and
-- skips these rules, so every agent write must name its project.

-- Projects and people ---------------------------------------------------------

create table public.projects (
  id text primary key check (id ~ '^[a-z0-9-]+$'),   -- short name, e.g. godbox
  title text not null,
  created_at timestamptz not null default now()
);

create table public.project_repos (
  project text not null references public.projects on delete cascade,
  repo text not null,                 -- folder name, e.g. card-game
  label text not null default '',     -- e.g. Card game
  url text,
  primary key (project, repo)
);

create type public.member_role as enum ('director', 'contributor', 'viewer');

create table public.members (
  project text not null references public.projects on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role public.member_role not null default 'viewer',
  name text not null default '',
  primary key (project, user_id)
);

-- What the game defines --------------------------------------------------------

create table public.kinds (
  project text not null references public.projects on delete cascade,
  key text not null,                  -- e.g. plant
  label text not null,                -- e.g. Plants
  "group" text not null default '',   -- e.g. World
  repo text,
  position int not null default 0,
  primary key (project, key)
);

-- A snapshot of one model, published by an agent from the game repo.
create table public.models (
  project text not null references public.projects on delete cascade,
  id text not null,                   -- e.g. plant:oak
  kind text not null,
  key text not null,
  name text not null,
  text text not null default '',
  risk text not null default '',
  props jsonb not null default '{}',
  prop_docs jsonb not null default '{}',
  links jsonb not null default '[]',  -- [{ rel, to }]
  source jsonb,                       -- { repo, file }
  code jsonb not null default '[]',   -- [{ rel, start, end, text }] the source lines behind it
  updated_at timestamptz not null default now(),
  primary key (project, id),
  foreign key (project, kind) references public.kinds on delete cascade
);

-- What the director adds ---------------------------------------------------------

-- Requests and proposals get a short number per project (r12, p3).
create function public.next_number() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.number is null then
    execute format('select coalesce(max(number), 0) + 1 from public.%I where project = $1', tg_table_name)
      into new.number using new.project;
  end if;
  return new;
end $$;

-- A file on a model: an image, a sound, a doc. It sits in the studio bucket.
create table public.files (
  id uuid primary key default gen_random_uuid(),
  project text not null references public.projects on delete cascade,
  model text not null,
  slot text not null check (slot in ('image', 'sound', 'model', 'doc')),
  path text not null unique,          -- <project>/models/<kind>/<key>/<name>
  name text not null,
  by_name text not null default '',
  by_user uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.requests (
  project text not null references public.projects on delete cascade,
  number int not null,
  model text not null,
  slot text not null default 'note',
  file uuid references public.files on delete set null,
  note text not null default '',
  status text not null default 'open' check (status in ('open', 'done', 'dropped')),
  by_name text not null default '',
  by_user uuid default auth.uid(),
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by text,
  how text,
  primary key (project, number)
);
create trigger requests_number before insert on public.requests
  for each row execute function public.next_number();

-- A look an agent offers, waiting for a director's eye.
create table public.proposals (
  project text not null references public.projects on delete cascade,
  number int not null,
  model text not null,
  slot text not null default 'look',  -- look, sound, camera, shader, ...
  status text not null default 'pending' check (status in ('pending', 'changes', 'approved', 'rejected')),
  by_name text not null default 'agent',
  opened_at timestamptz not null default now(),
  request int,
  primary key (project, number)
);
create trigger proposals_number before insert on public.proposals
  for each row execute function public.next_number();

create table public.proposal_rounds (
  project text not null,
  proposal int not null,
  round int not null,
  media text[] not null default '{}', -- paths in the studio bucket
  note text not null default '',
  change text not null default '',    -- where the work lives, e.g. a PR link
  at timestamptz not null default now(),
  primary key (project, proposal, round),
  foreign key (project, proposal) references public.proposals on delete cascade
);

create table public.verdicts (
  id bigint generated always as identity primary key,
  project text not null,
  proposal int not null,
  round int not null,
  status text not null check (status in ('approved', 'changes', 'rejected')),
  note text not null default '',
  by_name text not null default '',
  by_user uuid default auth.uid(),
  at timestamptz not null default now(),
  foreign key (project, proposal) references public.proposals on delete cascade
);

-- Free space to think in. One row per item so two people can work on one board.
create table public.boards (
  id uuid primary key default gen_random_uuid(),
  project text not null references public.projects on delete cascade,
  name text not null,
  view jsonb not null default '{"x":0,"y":0,"zoom":1}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.board_items (
  id uuid primary key default gen_random_uuid(),
  board uuid not null references public.boards on delete cascade,
  project text not null references public.projects on delete cascade,
  type text not null check (type in ('image', 'video', 'audio', 'note', 'stroke', 'embed')),
  x real not null default 0,
  y real not null default 0,
  w real,
  h real,
  z int not null default 0,
  data jsonb not null default '{}',   -- src (bucket path), text, points, width, url ...
  updated_at timestamptz not null default now()
);

-- Research: docs and learning arcs, full text in Markdown.
create table public.docs (
  id uuid primary key default gen_random_uuid(),
  project text not null references public.projects on delete cascade,
  slug text not null,
  title text not null,
  shelf text not null default '',
  kind text not null default 'doc' check (kind in ('doc', 'arc', 'note')),
  date date,
  summary text not null default '',
  tags text[] not null default '{}',
  source_url text,
  body text not null default '',
  updated_at timestamptz not null default now(),
  unique (project, slug)
);

create index on public.models (project, kind);
create index on public.files (project, model);
create index on public.requests (project, model);
create index on public.proposals (project, model);
create index on public.board_items (board);
create index on public.docs (project, shelf);

-- Who may do what ----------------------------------------------------------------

create function public.role_in(p text) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select role from public.members where project = p and user_id = (select auth.uid())
$$;

create function public.is_member(p text) returns boolean
language sql stable set search_path = '' as $$ select public.role_in(p) is not null $$;

create function public.can_write(p text) returns boolean
language sql stable set search_path = '' as $$ select public.role_in(p) in ('director', 'contributor') $$;

alter table public.projects enable row level security;
alter table public.project_repos enable row level security;
alter table public.members enable row level security;
alter table public.kinds enable row level security;
alter table public.models enable row level security;
alter table public.files enable row level security;
alter table public.requests enable row level security;
alter table public.proposals enable row level security;
alter table public.proposal_rounds enable row level security;
alter table public.verdicts enable row level security;
alter table public.boards enable row level security;
alter table public.board_items enable row level security;
alter table public.docs enable row level security;

grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update, delete on public.files, public.requests, public.boards, public.board_items, public.docs to authenticated;
revoke all on all tables in schema public from anon;

create policy "members read" on public.projects for select to authenticated using (public.is_member(id));
create policy "members read" on public.project_repos for select to authenticated using (public.is_member(project));
create policy "members read" on public.members for select to authenticated using (public.is_member(project));
create policy "members read" on public.kinds for select to authenticated using (public.is_member(project));
create policy "members read" on public.models for select to authenticated using (public.is_member(project));
create policy "members read" on public.proposals for select to authenticated using (public.is_member(project));
create policy "members read" on public.proposal_rounds for select to authenticated using (public.is_member(project));
create policy "members read" on public.verdicts for select to authenticated using (public.is_member(project));

-- Files, requests, boards and research: read by members, written by directors and contributors.
do $$
declare t text;
begin
  foreach t in array array['files', 'requests', 'boards', 'board_items', 'docs'] loop
    execute format('create policy "members read" on public.%I for select to authenticated using (public.is_member(project))', t);
    execute format('create policy "writers add" on public.%I for insert to authenticated with check (public.can_write(project))', t);
    execute format('create policy "writers change" on public.%I for update to authenticated using (public.can_write(project)) with check (public.can_write(project))', t);
    execute format('create policy "writers remove" on public.%I for delete to authenticated using (public.can_write(project))', t);
  end loop;
end $$;

-- A director's verdict on a proposal. Approving opens a request to ship it.
create function public.decide(p text, proposal_number int, verdict text, verdict_note text default '')
returns public.proposals
language plpgsql security definer set search_path = '' as $$
declare
  prop public.proposals;
  last public.proposal_rounds;
  who text;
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
    insert into public.requests (project, model, slot, note, by_name)
      values (p, prop.model, prop.slot,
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

revoke execute on function public.decide(text, int, text, text) from public, anon;
grant execute on function public.decide(text, int, text, text) to authenticated;
revoke execute on function public.role_in(text) from public, anon;
grant execute on function public.role_in(text), public.is_member(text), public.can_write(text) to authenticated;

-- Live updates for both screens.
alter publication supabase_realtime add table
  public.models, public.kinds, public.files, public.requests, public.proposals,
  public.proposal_rounds, public.verdicts, public.boards, public.board_items, public.docs;

-- Media: one private bucket, a folder per project.
insert into storage.buckets (id, name, public) values ('studio', 'studio', false)
  on conflict (id) do nothing;

create policy "studio members read" on storage.objects for select to authenticated
  using (bucket_id = 'studio' and public.is_member((storage.foldername(name))[1]));
create policy "studio writers add" on storage.objects for insert to authenticated
  with check (bucket_id = 'studio' and public.can_write((storage.foldername(name))[1]));
create policy "studio writers change" on storage.objects for update to authenticated
  using (bucket_id = 'studio' and public.can_write((storage.foldername(name))[1]));
create policy "studio writers remove" on storage.objects for delete to authenticated
  using (bucket_id = 'studio' and public.can_write((storage.foldername(name))[1]));
