-- FR-27.4 Room characters: the backstop for a host who forgets End Broadcast.
--
-- Characters already stop the moment a room is wrapped: 'wrapped' is not in
-- the state list below. A room left in postgame kept them (and this cron's
-- HTTP call) going for as long as it sat there, so postgame now counts only
-- for the first 30 minutes after full time.
--
-- 30 = CHARACTER_CONFIG.postgameMaxMin (lib/characterConfig.ts), which applies
-- the same rule inside the tick; npm run test:characters compares the two.
-- The moment of full time is the room's own stop2h / stop_et clock event. A
-- postgame room with no such event counts as over, the same as in the app.

create or replace function public.character_tick_due()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.rooms r
    where r.kind = 'match'
      and r.characters_on
      and (
        r.state in ('pregame', 'live_1h', 'halftime', 'live_2h', 'extra_time')
        or (r.state = 'waiting' and r.chat_open)
        or (
          r.state = 'postgame'
          and exists (
            select 1 from public.clock_events c
            where c.room_id = r.id
              and c.action in ('stop2h', 'stop_et')
              and c.server_ts > now() - interval '30 minutes'
          )
        )
      )
  );
$$;
revoke execute on function public.character_tick_due() from public, anon, authenticated;
