-- Sim reports: one row per balance report the world-engine CI makes on main
-- (its runs.jsonl on the sim-history branch). Members read them in Studio's
-- Sim reports screen. CI adds them through add_sim_runs with a key that can do
-- nothing else; only the key's hash is stored, and nobody can read that table.

create table public.sim_runs (
  project text not null references public.projects on delete cascade,
  commit text not null,
  date timestamptz not null,
  subject text not null default '',
  run_url text,
  folder text not null default '',
  summary jsonb not null,          -- seed, land, years, seconds, warnings, checks, cover, animals
  added_at timestamptz not null default now(),
  primary key (project, commit)
);
alter table public.sim_runs enable row level security;
grant select on public.sim_runs to authenticated;
create policy "members read" on public.sim_runs for select to authenticated
  using (public.is_member(project));

create table public.sim_keys (
  project text not null references public.projects on delete cascade,
  key_hash text primary key        -- sha256 of the key, hex
);
alter table public.sim_keys enable row level security; -- no policies: no one reads it

-- Adds the runs it doesn't have yet; returns how many were new.
create function public.add_sim_runs(p_key text, p_runs jsonb) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare
  proj text;
  n int;
begin
  select project into proj from public.sim_keys
    where key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex');
  if proj is null then raise exception 'unknown key'; end if;
  insert into public.sim_runs (project, commit, date, subject, run_url, folder, summary)
    select proj, r->>'commit', (r->>'date')::timestamptz, coalesce(r->>'subject', ''),
           nullif(r->>'run', ''), coalesce(r->>'folder', ''), r->'summary'
    from jsonb_array_elements(p_runs) r
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.add_sim_runs(text, jsonb) from public;
grant execute on function public.add_sim_runs(text, jsonb) to anon, authenticated;
