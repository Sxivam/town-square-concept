-- Town Square operator UGC: database schema for Supabase (Postgres).
-- Run once in the Supabase SQL editor (safe to re-run).
--
-- Only the server talks to this database, with the service role key (which bypasses RLS).
-- RLS is enabled on every table with NO policies, so the anon / authenticated keys can read and write nothing.

create extension if not exists pgcrypto;

-- creators ---------------------------------------------------------------
create table if not exists public.creators (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  name        text not null,
  handle      text not null unique,
  email       text,
  track       text not null check (track in ('genz', 'operator')),
  persona     text,
  role        text,
  company     text,
  team_size   text,
  platforms   text[] not null default '{}',
  why         text,
  ref         text,                       -- handle of the creator who referred them
  token_hash  text not null unique,       -- sha256 of the creator token; the token itself is never stored
  status      text not null default 'active' check (status in ('active', 'paused', 'removed'))
);
create index if not exists creators_ref_idx on public.creators (ref);

-- intake: one batch = one POST /api/intake ----------------------------------
create table if not exists public.intake_reels (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  creator_id   uuid not null references public.creators (id) on delete cascade,
  batch_id     uuid not null,
  position     int not null default 0,
  url          text not null,
  shortcode    text not null,
  ok           boolean not null default false,
  caption      text,
  hook         text,
  format_guess text,
  on_camera    text,
  style        text,
  likes        bigint,
  comments     bigint,
  views        bigint,
  posted_at    text,                      -- YYYY-MM-DD as read from the page, when known
  notes        text
);
create index if not exists intake_reels_batch_idx on public.intake_reels (batch_id, position);
create index if not exists intake_reels_creator_idx on public.intake_reels (creator_id);

create table if not exists public.intake_profiles (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  creator_id         uuid not null references public.creators (id) on delete cascade,
  batch_id           uuid not null,
  voice              text,
  strengths          jsonb not null default '[]',
  gaps               jsonb not null default '[]',
  best_fit_formats   jsonb not null default '[]',
  recommended_angles jsonb not null default '[]',
  score_0_100        int check (score_0_100 between 0 and 100),
  model              text,
  mock               boolean not null default false
);
create index if not exists intake_profiles_creator_idx on public.intake_profiles (creator_id, created_at desc);

-- submissions: one per brief check ----------------------------------------------
create table if not exists public.submissions (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  creator_id    uuid not null references public.creators (id) on delete cascade,
  format_id     text not null,
  angle_title   text,
  transcript    text,
  duration_sec  numeric,
  video_path    text,                     -- object path in the ugc-videos bucket
  caption_draft text,
  frame_count   int not null default 0,
  verdict       text check (verdict in ('pass', 'fix', 'reject')),
  score_0_100   int check (score_0_100 between 0 and 100),
  review_status text not null default 'pending' check (review_status in ('pending', 'approved', 'changes', 'rejected')),
  review_note   text,
  reviewed_at   timestamptz
);
create index if not exists submissions_creator_idx on public.submissions (creator_id, created_at desc);
create index if not exists submissions_review_idx on public.submissions (review_status, created_at desc);

create table if not exists public.checks (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  submission_id     uuid not null references public.submissions (id) on delete cascade,
  model             text,
  mock              boolean not null default false,
  verdict           text not null check (verdict in ('pass', 'fix', 'reject')),
  score_0_100       int check (score_0_100 between 0 and 100),
  rules             jsonb not null default '[]',   -- [{id,text,severity,status,note,at_sec}]
  summary           text,
  fixes             jsonb not null default '[]',
  suggested_caption text,
  brief_version     int
);
create index if not exists checks_submission_idx on public.checks (submission_id, created_at desc);

-- posts: the live reel links ---------------------------------------------------------
create table if not exists public.posts (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  creator_id         uuid not null references public.creators (id) on delete cascade,
  submission_id      uuid not null references public.submissions (id) on delete cascade,
  url                text not null unique,
  platform           text not null check (platform in ('instagram', 'tiktok', 'linkedin', 'youtube', 'x')),
  views              bigint not null default 0 check (views >= 0),
  ad_spend           numeric(12, 2) not null default 0 check (ad_spend >= 0),
  metrics_updated_at timestamptz
);
create index if not exists posts_creator_idx on public.posts (creator_id, created_at desc);
create index if not exists posts_submission_idx on public.posts (submission_id);

-- reviews: every admin decision, kept as history ---------------------------------------------
create table if not exists public.reviews (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  decision      text not null check (decision in ('approved', 'changes', 'rejected')),
  note          text,
  reviewer      text
);
create index if not exists reviews_submission_idx on public.reviews (submission_id, created_at desc);

-- RLS: on, with no policies. The service role bypasses RLS; nobody else gets in. ---------------
alter table public.creators        enable row level security;
alter table public.intake_reels    enable row level security;
alter table public.intake_profiles enable row level security;
alter table public.submissions     enable row level security;
alter table public.checks          enable row level security;
alter table public.posts           enable row level security;
alter table public.reviews         enable row level security;

-- belt and braces: no table grants for the public roles either
revoke all on public.creators, public.intake_reels, public.intake_profiles, public.submissions,
              public.checks, public.posts, public.reviews from anon, authenticated;

-- Storage: private bucket for draft videos (uploads go through signed upload URLs from /api/upload-url).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ugc-videos', 'ugc-videos', false, 524288000, array['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
-- storage.objects already has RLS on in Supabase; we add no policies, so only the service role can read or sign.

-- ============================================================================================
-- Connect Instagram (Instagram API with Facebook Login for Business). Idempotent: safe to run on an existing database.
-- ============================================================================================

-- intake_reels: where each reel's data came from, plus the numbers the official API gives us.
--   source: 'link' (we read the public page), 'typed' (the creator typed caption + views), 'ig_api' (their own account
--   through the Instagram API). Other tools may add their own values, so there is no check constraint.
alter table public.intake_reels add column if not exists source             text default 'link';
alter table public.intake_reels add column if not exists ig_media_id        text;
alter table public.intake_reels add column if not exists media_type         text;   -- VIDEO | IMAGE | CAROUSEL_ALBUM
alter table public.intake_reels add column if not exists media_product_type text;   -- REELS | FEED | ...
alter table public.intake_reels add column if not exists thumbnail_url      text;
alter table public.intake_reels add column if not exists reach              bigint;
alter table public.intake_reels add column if not exists shares             bigint;
alter table public.intake_reels add column if not exists saved              bigint;
alter table public.intake_reels add column if not exists metrics_at         timestamptz;
-- author: the handle that posted the reel, as read by the team in a logged-in browser (POST /api/admin/enrich, source 'chrome')
alter table public.intake_reels add column if not exists author             text;
create index if not exists intake_reels_source_idx on public.intake_reels (creator_id, source);

-- ig_accounts: one connected Instagram professional account per creator, read through Facebook Login for Business.
-- token_enc is the long-lived Facebook user token (~60 days, no refresh) encrypted with AES-256-GCM (key: TOKEN_ENC_KEY env).
-- The plain token is never stored. page_id is the Facebook Page the Instagram account is linked to.
-- sync_batch_id points at the intake_reels rows (source 'ig_api') from the latest sync.
create table if not exists public.ig_accounts (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  creator_id    uuid not null unique references public.creators (id) on delete cascade,
  ig_user_id    text not null,
  username      text,
  account_type  text,                     -- PROFESSIONAL (Facebook Login) | MEDIA_CREATOR (demo)
  token_enc     text not null,
  expires_at    timestamptz,
  connected_at  timestamptz not null default now(),
  permissions   text,                     -- comma separated permissions the creator granted
  insights      boolean not null default false,
  mock          boolean not null default false,
  sync_batch_id uuid,
  synced_at     timestamptz
);
create index if not exists ig_accounts_ig_user_idx on public.ig_accounts (ig_user_id);
-- Facebook Login (2026-12-07): which Page the Instagram account came through, how it was picked, and reconnect state
alter table public.ig_accounts add column if not exists page_id         text;
alter table public.ig_accounts add column if not exists page_name       text;
alter table public.ig_accounts add column if not exists picked_by       text;     -- handle | first
alter table public.ig_accounts add column if not exists ig_count        integer;  -- Instagram accounts found across the person's Pages
alter table public.ig_accounts add column if not exists needs_reconnect boolean not null default false;
alter table public.ig_accounts add column if not exists reconnect_why   text;     -- expired | revoked
alter table public.intake_reels add column if not exists total_interactions bigint;

alter table public.ig_accounts enable row level security;
revoke all on public.ig_accounts from anon, authenticated;

-- The server talks to these tables through the Data API as service_role. Newer Supabase projects can be created with
-- "grant API access to new tables automatically" off, so grant it explicitly (service_role only; anon/authenticated stay out).
grant usage on schema public to service_role;
grant select, insert, update, delete on public.creators, public.intake_reels, public.intake_profiles, public.submissions,
      public.checks, public.posts, public.reviews, public.ig_accounts to service_role;
