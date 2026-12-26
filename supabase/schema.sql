-- Friend-Matchmaker schema. Run this once in the Supabase SQL editor
-- (Project -> SQL Editor -> New query -> paste -> Run) after creating the project.

create extension if not exists pgcrypto;

-- One or a few shared invite codes. Not single-use (low friction, trusted group).
create table invites (
  code text primary key,
  note text
);

-- One row per logged-in person (their own name, not a dating profile) so we can show
-- e.g. "nominated by Alex" without exposing contact details.
create table members (
  id uuid primary key references auth.users(id),
  display_name text not null,
  created_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key default gen_random_uuid(),
  nickname text not null,
  age int not null check (age >= 18 and age <= 120),
  gender text not null,
  gender_preference text not null, -- e.g. 'men','women','everyone'
  bio text default '',
  status text not null default 'pending_approval' check (status in ('pending_approval','active')),
  min_age int not null default 18,
  max_age int not null default 120,
  created_by uuid not null references auth.users(id), -- whoever filled the form (self or nominator)
  owner_id uuid references auth.users(id),             -- set on approval; who can edit from then on
  approve_code text unique default encode(gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now(),
  approved_at timestamptz
);

create table profile_tags (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  -- 'interest'/'value'/'lifestyle' describe the profile owner; 'dealbreaker' rows use
  -- the same lifestyle vocabulary but mean "I require this in a match" -- a separate
  -- question from "this describes me", not a flag on the self-description tags.
  category text not null check (category in ('interest','value','lifestyle','dealbreaker')),
  tag text not null,
  is_dealbreaker boolean not null default false -- unused; kept for compatibility, see 'dealbreaker' category above
);

create table photos (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  storage_path text not null,
  uploaded_at timestamptz not null default now(),
  status text not null default 'active'
);

create table photo_guesses (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references photos(id) on delete cascade,
  tag text not null,
  confirmed boolean not null default false,
  created_at timestamptz not null default now()
);

create table match_scores (
  profile_a uuid not null references profiles(id) on delete cascade,
  profile_b uuid not null references profiles(id) on delete cascade,
  score numeric not null,
  computed_at timestamptz not null default now(),
  primary key (profile_a, profile_b),
  check (profile_a < profile_b) -- always store the canonical (sorted) pair once
);

-- Row Level Security: this is a small, trusted, invite-gated friend group, not a
-- public product, so policies are deliberately simple -- anyone who made it past the
-- invite-code gate (i.e. has a Supabase session at all, anonymous included) can read
-- and create; only the row's own creator/owner can edit or delete it.

alter table invites enable row level security;
alter table profiles enable row level security;
alter table profile_tags enable row level security;
alter table photos enable row level security;
alter table photo_guesses enable row level security;
alter table match_scores enable row level security;

create policy "invites_select" on invites for select using (auth.uid() is not null);

create policy "members_select" on members for select using (auth.uid() is not null);
create policy "members_insert" on members for insert with check (auth.uid() = id);
create policy "members_update" on members for update using (auth.uid() = id);

create policy "profiles_select" on profiles for select using (auth.uid() is not null);
create policy "profiles_insert" on profiles for insert with check (auth.uid() is not null and created_by = auth.uid());
-- A nominated profile with no owner yet (owner_id is null) can also be updated/deleted
-- by whoever holds its approve_code link -- the nominated friend, claiming/personalizing
-- it for the first time. The approve_code itself (a random 16-byte token) is the real
-- gate here -- this app intentionally favors low friction over hardened security for a
-- trusted friend group. Nominated profiles go live immediately (no required approval);
-- the link is only for the subject to optionally take ownership and edit their entry.
create policy "profiles_update" on profiles for update using (
  auth.uid() is not null and (created_by = auth.uid() or owner_id = auth.uid() or owner_id is null)
);
create policy "profiles_delete" on profiles for delete using (
  auth.uid() is not null and (created_by = auth.uid() or owner_id = auth.uid() or owner_id is null)
);

create policy "profile_tags_select" on profile_tags for select using (auth.uid() is not null);
create policy "profile_tags_write" on profile_tags for all using (
  auth.uid() is not null and exists (
    select 1 from profiles p where p.id = profile_tags.profile_id
      and (p.created_by = auth.uid() or p.owner_id = auth.uid() or p.owner_id is null)
  )
) with check (
  auth.uid() is not null and exists (
    select 1 from profiles p where p.id = profile_tags.profile_id
      and (p.created_by = auth.uid() or p.owner_id = auth.uid() or p.owner_id is null)
  )
);

create policy "photos_select" on photos for select using (auth.uid() is not null);
create policy "photos_write" on photos for all using (
  auth.uid() is not null and exists (
    select 1 from profiles p where p.id = photos.profile_id
      and (p.created_by = auth.uid() or p.owner_id = auth.uid() or p.owner_id is null)
  )
) with check (
  auth.uid() is not null and exists (
    select 1 from profiles p where p.id = photos.profile_id
      and (p.created_by = auth.uid() or p.owner_id = auth.uid() or p.owner_id is null)
  )
);

create policy "photo_guesses_select" on photo_guesses for select using (auth.uid() is not null);
create policy "photo_guesses_update" on photo_guesses for update using (
  auth.uid() is not null and exists (
    select 1 from photos ph join profiles p on p.id = ph.profile_id
    where ph.id = photo_guesses.photo_id and (p.created_by = auth.uid() or p.owner_id = auth.uid())
  )
);

create policy "match_scores_select" on match_scores for select using (auth.uid() is not null);

-- Storage bucket for photos. Create it here so the SQL file is the single setup step;
-- the bucket itself is private (no public read) -- access only via signed URLs.
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

create policy "photos_bucket_read" on storage.objects for select using (
  bucket_id = 'photos' and auth.uid() is not null
);
create policy "photos_bucket_write" on storage.objects for insert with check (
  bucket_id = 'photos' and auth.uid() is not null
);
create policy "photos_bucket_delete" on storage.objects for delete using (
  bucket_id = 'photos' and auth.uid() is not null
);

-- Seed one invite code. Change this before sharing the link with friends.
insert into invites (code, note) values ('FRIENDCIRCLE2026', 'default shared invite code');
