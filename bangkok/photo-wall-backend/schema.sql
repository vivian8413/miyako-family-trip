create table public.travel_wall_photos (
 id uuid primary key default gen_random_uuid(),
 trip_token uuid not null references travel_private.trips(token),
 owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
 nickname text not null check (char_length(nickname) between 1 and 60),
 filename text not null check (char_length(filename) between 1 and 220),
 mime text not null check (mime in ('image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','image/avif','image/tiff','image/bmp')),
 bytes bigint not null check (bytes between 1 and 52428800),
 object_path text not null unique,
 ready boolean not null default false,
 created_at timestamptz not null default now()
);
create index travel_wall_photos_trip_created_idx on public.travel_wall_photos(trip_token,created_at desc,id);
alter table public.travel_wall_photos enable row level security;
revoke all on public.travel_wall_photos from public,anon,authenticated;
grant select,insert,update,delete on public.travel_wall_photos to service_role;
grant execute on function public.travel_read(uuid) to service_role;

alter table public.travel_wall_photos add column caption text not null default '' check (char_length(caption)<=42);
create table public.travel_wall_likes (
 photo_id uuid not null references public.travel_wall_photos(id) on delete cascade,
 owner_hash text not null check (owner_hash ~ '^[0-9a-f]{64}$'),
 primary key(photo_id,owner_hash)
);
alter table public.travel_wall_likes enable row level security;
revoke all on public.travel_wall_likes from public,anon,authenticated;
grant select,insert,delete on public.travel_wall_likes to service_role;
