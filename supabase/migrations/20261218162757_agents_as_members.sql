-- Agents on a member's computer act through that member's sign-in (Studio's
-- saved session), so they need no secret key. Writers (directors and
-- contributors) may open proposals and add rounds; only decide() sets a verdict.

grant insert on public.proposals, public.proposal_rounds to authenticated;

create policy "writers propose" on public.proposals for insert to authenticated
  with check (public.can_write(project) and status = 'pending' and request is null);

create policy "writers add rounds" on public.proposal_rounds for insert to authenticated
  with check (public.can_write(project));

-- A new round after "changes" puts the proposal back to pending. Nothing else.
create function public.reopen(p text, proposal_number int)
returns public.proposals
language plpgsql security definer set search_path = '' as $$
declare prop public.proposals;
begin
  if not public.can_write(p) then raise exception 'Not a writer in %', p; end if;
  update public.proposals set status = 'pending'
    where project = p and number = proposal_number and status in ('pending', 'changes')
    returning * into prop;
  if not found then raise exception 'p% is not waiting for a new round', proposal_number; end if;
  return prop;
end $$;

revoke execute on function public.reopen(text, int) from public, anon;
grant execute on function public.reopen(text, int) to authenticated;

-- Media for proposals go under <project>/proposals/, which the studio bucket's
-- writer policies already allow.
