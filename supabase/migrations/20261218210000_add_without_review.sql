-- Studio stops reviewing. Agents add their work (pictures, clips, sounds, docs)
-- straight onto a model; the director asks for changes in a note when he wants
-- them. Proposals and verdicts stay as a record of how things were done before.

-- What an agent says about a file it added, and where the work lives.
alter table public.files add column note text not null default '';
alter table public.files add column change text not null default '';

-- Every proposal still waiting goes into the catalog as it stands: each file of
-- its latest round lands on its model, and the proposal is marked approved.
do $$
declare
  prop record;
  last public.proposal_rounds;
  f text;
begin
  for prop in select * from public.proposals where status = 'pending' order by project, number loop
    select * into last from public.proposal_rounds
      where project = prop.project and proposal = prop.number order by round desc limit 1;
    if found then
      foreach f in array coalesce(last.media, '{}') loop
        insert into public.files (project, model, slot, path, name, by_name, note, change)
          values (prop.project, prop.model,
            case when lower(f) ~ '\.(mp3|wav|ogg|m4a|aiff?|flac)$' then 'sound'
                 when lower(f) ~ '\.(md|txt|pdf|html)$' then 'doc'
                 else 'image' end,
            f, 'p' || prop.number || '-' || regexp_replace(f, '^.*/', ''), prop.by_name,
            coalesce(last.note, ''), coalesce(last.change, ''))
          on conflict (path) do nothing;
      end loop;
    end if;
    insert into public.verdicts (project, proposal, round, status, note, by_name)
      values (prop.project, prop.number, coalesce(last.round, 1), 'approved', 'Added to the catalog when Studio stopped reviewing', '');
    update public.proposals set status = 'approved' where project = prop.project and number = prop.number;
  end loop;
end $$;
