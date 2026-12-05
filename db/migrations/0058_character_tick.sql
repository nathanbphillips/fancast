-- FR-27 Room characters, Phase C: what the tick needs to remember.
--
-- 1. The Bluesky session. Bluesky allows only 10 sign-ins a day per account
--    (measured 2026-12-05: ratelimit-policy 10;w=86400 on createSession), so
--    the tick signs in once, keeps the session here and refreshes it. One row.
-- 2. Per-room tick state: a claim so two ticks never run the same room at
--    once, and the time each goal/card/penalty/VAR event first showed in the
--    room's stats (27.8 spoiler hold).
-- 3. An index for "this character's own recent messages" (27.14).
-- Service role only: RLS on, no client policies.

create table if not exists public.character_bluesky_session (
  id smallint primary key default 1 check (id = 1),
  did text not null,
  access_jwt text not null,
  refresh_jwt text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.character_room_state (
  room_id uuid primary key references public.rooms(id) on delete cascade,
  tick_claimed_at timestamptz,
  -- { "<stats event id>": <epoch ms first seen> }
  seen_events jsonb not null default '{}'::jsonb
);

alter table public.character_bluesky_session enable row level security;
alter table public.character_room_state enable row level security;

create index if not exists chat_messages_user_created_idx
  on public.chat_messages (user_id, created_at desc);
