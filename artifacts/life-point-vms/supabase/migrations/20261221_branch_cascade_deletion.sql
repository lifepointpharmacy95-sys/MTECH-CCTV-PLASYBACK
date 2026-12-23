-- Branch removal also removes its camera inventory records.
alter table public.cameras drop constraint if exists cameras_branch_id_fkey;
alter table public.cameras add constraint cameras_branch_id_fkey
  foreign key (branch_id) references public.branches(id) on delete cascade;

drop policy if exists "Signed-in staff can delete branches" on public.branches;
create policy "Signed-in staff can delete branches"
  on public.branches for delete to authenticated using (true);

grant delete on table public.branches to authenticated;
