-- Add branch-PC archive endpoints and camera metadata for the Hikvision SD-card fallback.
alter table public.branches
  add column if not exists archive_url text not null default '';

alter table public.cameras
  add column if not exists brand text not null default 'unknown';

alter table public.cameras
  add column if not exists camera_local_ip text not null default '';

alter table public.cameras
  drop constraint if exists cameras_brand_check;

alter table public.cameras
  add constraint cameras_brand_check
  check (brand in ('hikvision', 'ezviz', 'unknown'));
