-- Allow authenticated operators to remove camera inventory records from Devices.
drop policy if exists "Signed-in staff can delete cameras" on public.cameras;
create policy "Signed-in staff can delete cameras"
  on public.cameras for delete to authenticated using (true);

grant delete on table public.cameras to authenticated;
