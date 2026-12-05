-- FR-27 Room characters (PRD-10, founder 2026-12-05), Phase A foundation.
--
-- Characters are ordinary profile rows flagged is_character. They post in
-- Arseradio match rooms but are kept out of every count (27.3). The flag is
-- service-role only: profiles has no client UPDATE or INSERT policy (0001), so
-- no browser session can set it.
--
-- Also fixes a live bug: recompute_all_profile_stats (the nightly self-heal)
-- never got the `deleted_at is null` clauses 0044 added to the single-user
-- function, so every night it put author-deleted messages back into fan score.

-- ------------------------------------------------------------ columns
alter table public.profiles
  add column if not exists is_character boolean not null default false;

alter table public.rooms
  add column if not exists characters_on boolean not null default true;

-- ------------------------------------------------------------ the one predicate
-- Every SQL count that must leave characters out routes through this, the way
-- host checks route through isRoomHost in app code.
create or replace function public.is_character(uid uuid)
returns boolean
language sql
stable
as $$
  select coalesce(
    (select p.is_character from public.profiles p where p.user_id = uid),
    false
  );
$$;

-- ------------------------------------------------------------ tables
-- the cast: one row per character profile (voice = the persona brief)
create table if not exists public.characters (
  user_id uuid primary key references public.profiles(user_id) on delete cascade,
  voice text not null,
  active boolean not null default false,
  sort_order smallint not null default 0,
  last_posted_at timestamptz,
  created_at timestamptz not null default now()
);

-- a mood snapshot: never any post text, handle or link (27.5)
create table if not exists public.room_mood (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  taken_at timestamptz not null default now(),
  volume integer not null default 0,
  topics jsonb not null default '[]'::jsonb,
  -- 27.8: a snapshot taken in the minute after a goal/card/penalty/VAR event
  -- gives the event away, so it is held like a reaction message
  held_until timestamptz
);
create index if not exists room_mood_room_taken_idx
  on public.room_mood (room_id, taken_at desc);

-- one row per character message or host question (27.12)
create table if not exists public.character_log (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  message_id uuid references public.chat_messages(id) on delete set null,
  question_id uuid references public.questions(id) on delete set null,
  kind text not null
    check (kind in ('mood', 'room_question', 'host_question', 'opinion', 'reply')),
  mood_id uuid references public.room_mood(id) on delete set null,
  held_until timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists character_log_room_created_idx
  on public.character_log (room_id, created_at desc);

-- service role only: RLS on, no client policies at all
alter table public.characters enable row level security;
alter table public.room_mood enable row level security;
alter table public.character_log enable row level security;

-- ------------------------------------------------------------ fan score
-- One user. Same body as 0044, plus: a character never has a stats row.
create or replace function public.recompute_profile_stats(uid uuid)
returns void
language sql
as $$
  delete from public.profile_stats
  where user_id = uid and public.is_character(uid);

  insert into public.profile_stats (
    user_id, comments_count, upvotes_raw, upvotes_weighted,
    downvotes_raw, downvotes_weighted, fan_score, matches_attended, updated_at
  )
  select
    uid,
    coalesce(c.comments, 0),
    coalesce(v.up_raw, 0),
    coalesce(v.up_w, 0),
    coalesce(v.down_raw, 0),
    coalesce(v.down_w, 0),
    greatest(0, coalesce(c.comments, 0) + coalesce(v.up_w, 0) - coalesce(v.down_w, 0))::int,
    coalesce(a.attended, 0),
    now()
  from (select 1) x
  left join (
    select count(*) as comments
    from public.chat_messages
    where user_id = uid and hidden_at is null and deleted_at is null
  ) c on true
  left join (
    select
      count(*) filter (where mv.value = 1) as up_raw,
      coalesce(sum(mv.weight) filter (where mv.value = 1), 0) as up_w,
      count(*) filter (where mv.value = -1) as down_raw,
      coalesce(sum(mv.weight) filter (where mv.value = -1), 0) as down_w
    from public.message_votes mv
    join public.chat_messages m
      on m.id = mv.message_id
     and m.hidden_at is null
     and m.deleted_at is null
     and m.user_id = uid
  ) v on true
  left join (
    select count(*) as attended
    from (
      select room_id,
        sum(extract(epoch from (coalesce(ended_at, now()) - started_at))) as secs
      from public.listener_segments
      where user_id = uid
      group by room_id
    ) s
    where secs >= 900
  ) a on true
  where not public.is_character(uid)
  on conflict (user_id) do update set
    comments_count = excluded.comments_count,
    upvotes_raw = excluded.upvotes_raw,
    upvotes_weighted = excluded.upvotes_weighted,
    downvotes_raw = excluded.downvotes_raw,
    downvotes_weighted = excluded.downvotes_weighted,
    fan_score = excluded.fan_score,
    matches_attended = excluded.matches_attended,
    updated_at = now();
$$;

-- Everyone (nightly). Same body as 0033 plus the deleted_at clauses 0044
-- missed here, and characters skipped (their rows removed).
create or replace function public.recompute_all_profile_stats()
returns void
language sql
as $$
  delete from public.profile_stats s
  using public.profiles p
  where p.user_id = s.user_id and p.is_character;

  insert into public.profile_stats (
    user_id, comments_count, upvotes_raw, upvotes_weighted,
    downvotes_raw, downvotes_weighted, fan_score, matches_attended, updated_at
  )
  select
    p.user_id,
    coalesce(c.comments, 0),
    coalesce(v.up_raw, 0),
    coalesce(v.up_w, 0),
    coalesce(v.down_raw, 0),
    coalesce(v.down_w, 0),
    greatest(0, coalesce(c.comments, 0) + coalesce(v.up_w, 0) - coalesce(v.down_w, 0))::int,
    coalesce(a.attended, 0),
    now()
  from public.profiles p
  left join (
    select user_id, count(*) as comments
    from public.chat_messages
    where hidden_at is null and deleted_at is null
    group by user_id
  ) c on c.user_id = p.user_id
  left join (
    select m.user_id,
      count(*) filter (where mv.value = 1) as up_raw,
      coalesce(sum(mv.weight) filter (where mv.value = 1), 0) as up_w,
      count(*) filter (where mv.value = -1) as down_raw,
      coalesce(sum(mv.weight) filter (where mv.value = -1), 0) as down_w
    from public.message_votes mv
    join public.chat_messages m
      on m.id = mv.message_id and m.hidden_at is null and m.deleted_at is null
    group by m.user_id
  ) v on v.user_id = p.user_id
  left join (
    select user_id, count(*) as attended
    from (
      select user_id, room_id,
        sum(extract(epoch from (coalesce(ended_at, now()) - started_at))) as secs
      from public.listener_segments where user_id is not null group by user_id, room_id
    ) s where secs >= 900 group by user_id
  ) a on a.user_id = p.user_id
  where not p.is_character
  on conflict (user_id) do update set
    comments_count = excluded.comments_count,
    upvotes_raw = excluded.upvotes_raw,
    upvotes_weighted = excluded.upvotes_weighted,
    downvotes_raw = excluded.downvotes_raw,
    downvotes_weighted = excluded.downvotes_weighted,
    fan_score = excluded.fan_score,
    matches_attended = excluded.matches_attended,
    updated_at = now();
$$;

-- internal maintenance functions stay service-role only (as in 0033)
revoke execute on function public.recompute_profile_stats(uuid) from anon, authenticated;
revoke execute on function public.recompute_all_profile_stats() from anon, authenticated;
