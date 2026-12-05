-- FR-27 room characters: the cast doubles to 20 and rotates across matches
-- (founder 2026-12-05). No single match ever has more than 15 characters.
--
-- Each room gets a FIXED line-up the first time it needs one (the tick calls
-- ensure_room_character_lineup), so the same faces stay for the whole match.
-- The pick is least-recently-used among the switched-on characters, ties
-- broken at random: with 20 on and 15 per match, the 5 who sat out last
-- time are always in the next line-up.

alter table public.characters
  add column if not exists last_lineup_at timestamptz;

create table if not exists public.room_character_lineup (
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null references public.characters(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

-- service role only, like the other character tables
alter table public.room_character_lineup enable row level security;

-- Returns the room's line-up, creating it on first call. A transaction-scoped
-- advisory lock per room stops two overlapping ticks from both picking.
-- A character switched off mid-match stays in that match's line-up; the
-- sender must still check characters.active before posting.
create or replace function public.ensure_room_character_lineup(
  room uuid,
  max_per_match integer default 15
)
returns setof uuid
language plpgsql
as $$
begin
  perform pg_advisory_xact_lock(hashtext('character_lineup:' || room::text));

  if not exists (select 1 from public.room_character_lineup where room_id = room) then
    with picked as (
      select c.user_id
      from public.characters c
      where c.active
      order by c.last_lineup_at asc nulls first, random()
      limit greatest(0, least(max_per_match, 15))
    ), ins as (
      insert into public.room_character_lineup (room_id, user_id)
      select room, user_id from picked
      returning user_id
    )
    -- clock_timestamp, not now(): now() is frozen for the whole transaction,
    -- which would give two line-ups built in one transaction equal stamps
    update public.characters c
       set last_lineup_at = clock_timestamp()
      from ins
     where c.user_id = ins.user_id;
  end if;

  return query
    select l.user_id from public.room_character_lineup l where l.room_id = room;
end;
$$;

revoke execute on function public.ensure_room_character_lineup(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.ensure_room_character_lineup(uuid, integer)
  to service_role;
