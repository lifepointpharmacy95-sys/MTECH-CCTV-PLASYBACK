-- Run this in the Supabase SQL editor before connecting the VMS.
-- Management and camera metadata stay private to signed-in Supabase users.

create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  tailscale_domain text not null default '',
  archive_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cameras (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id) on delete cascade,
  code text not null unique,
  name text not null,
  zone text not null,
  stream_key text not null,
  brand text not null default 'unknown' check (brand in ('hikvision', 'ezviz', 'unknown')),
  camera_local_ip text not null default '',
  resolution text not null default 'HD',
  online boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Keep this setup script safe to re-run on an existing installation.
alter table public.branches add column if not exists archive_url text not null default '';
alter table public.cameras add column if not exists brand text not null default 'unknown';
alter table public.cameras add column if not exists camera_local_ip text not null default '';
alter table public.cameras drop constraint if exists cameras_branch_id_fkey;
alter table public.cameras add constraint cameras_branch_id_fkey
  foreign key (branch_id) references public.branches(id) on delete cascade;

alter table public.branches enable row level security;
alter table public.cameras enable row level security;

drop policy if exists "Signed-in staff can read branches" on public.branches;
create policy "Signed-in staff can read branches"
  on public.branches for select to authenticated using (true);
drop policy if exists "Signed-in staff can insert branches" on public.branches;
create policy "Signed-in staff can insert branches"
  on public.branches for insert to authenticated with check (true);
drop policy if exists "Signed-in staff can update branches" on public.branches;
create policy "Signed-in staff can update branches"
  on public.branches for update to authenticated using (true) with check (true);
drop policy if exists "Signed-in staff can delete branches" on public.branches;
create policy "Signed-in staff can delete branches"
  on public.branches for delete to authenticated using (true);

drop policy if exists "Signed-in staff can read cameras" on public.cameras;
create policy "Signed-in staff can read cameras"
  on public.cameras for select to authenticated using (true);
drop policy if exists "Signed-in staff can insert cameras" on public.cameras;
create policy "Signed-in staff can insert cameras"
  on public.cameras for insert to authenticated with check (true);
drop policy if exists "Signed-in staff can update cameras" on public.cameras;
create policy "Signed-in staff can update cameras"
  on public.cameras for update to authenticated using (true) with check (true);
drop policy if exists "Signed-in staff can delete cameras" on public.cameras;
create policy "Signed-in staff can delete cameras"
  on public.cameras for delete to authenticated using (true);

-- PostgREST also requires SQL privileges; RLS policies remain the row-level gate.
grant usage on schema public to authenticated;
grant select, insert, update on table public.branches, public.cameras to authenticated;
grant delete on table public.branches, public.cameras to authenticated;

insert into public.branches (code, name)
values
  ('LP-01', 'Main HQ Branch'),
  ('LP-02', 'Downtown Clinic'),
  ('LP-03', 'Northgate Mall'),
  ('LP-04', 'Westside Plaza'),
  ('LP-05', 'Eastview Medical'),
  ('LP-06', 'Harborview'),
  ('LP-07', 'Central Depot')
on conflict (code) do nothing;

insert into public.cameras (branch_id, code, name, zone, stream_key, resolution, online)
select b.id, c.code, c.name, c.name, c.code, c.resolution, c.online
from (values
  ('LP-01', 'CAM-01', 'Dispensary Counter', 'HD', true),
  ('LP-01', 'CAM-02', 'Main Entrance', 'HD', true),
  ('LP-01', 'CAM-03', 'Cash Register 01', 'HD', true),
  ('LP-01', 'CAM-04', 'Vault Storage', 'SD', true),
  ('LP-02', 'CAM-05', 'Reception Lobby', 'HD', true),
  ('LP-02', 'CAM-06', 'Rx Pickup Window', 'HD', true),
  ('LP-02', 'CAM-07', 'Retail Aisle A', 'SD', true),
  ('LP-03', 'CAM-08', 'Mall Entry Gate', 'HD', true),
  ('LP-03', 'CAM-09', 'OTC Health Shelves', 'SD', true),
  ('LP-03', 'CAM-10', 'POS Terminal 02', 'SD', false),
  ('LP-04', 'CAM-11', 'Drive-Thru Lane', 'HD', true),
  ('LP-04', 'CAM-12', 'Compounding Lab', 'HD', true),
  ('LP-04', 'CAM-13', 'Front Parking Lot', 'SD', true),
  ('LP-05', 'CAM-14', 'Waiting Lounge', 'HD', true),
  ('LP-05', 'CAM-15', 'Cold Chain Fridge', 'HD', true),
  ('LP-05', 'CAM-16', 'Rear Emergency Exit', 'SD', true),
  ('LP-06', 'CAM-17', 'Dispensary Desk', 'HD', true),
  ('LP-06', 'CAM-18', 'Loading Bay Dock', 'SD', false),
  ('LP-07', 'CAM-19', 'Central Warehouse', 'HD', true),
  ('LP-07', 'CAM-20', 'Dispatch Gate 01', 'SD', true)
) as c(branch_code, code, name, resolution, online)
join public.branches b on b.code = c.branch_code
on conflict (code) do nothing;
