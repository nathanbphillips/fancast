-- FR-27.10 Room characters, Phase D: Supabase Cron calls the tick every 30s.
--
-- The job does nothing unless BOTH are true:
--   1. the tick secret exists in Vault (name 'characters_tick_secret'); it is
--      added by hand, never in a migration, so it is never committed;
--   2. some match room with characters on is in a character state
--      (waiting with chat open, pregame .. postgame). The route still does
--      the full check (host allowlist, demo rooms, CHARACTERS_ENABLED).
-- So on a day with no live match the job is one cheap query and no HTTP call.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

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
        r.state in ('pregame', 'live_1h', 'halftime', 'live_2h', 'extra_time', 'postgame')
        or (r.state = 'waiting' and r.chat_open)
      )
  );
$$;
revoke execute on function public.character_tick_due() from public, anon, authenticated;

select cron.schedule(
  'character-tick',
  '30 seconds',
  $job$
  select net.http_post(
    url := 'https://arseradio.com/api/characters/tick',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || (
        select decrypted_secret from vault.decrypted_secrets
        where name = 'characters_tick_secret' limit 1
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  )
  where public.character_tick_due()
    and exists (select 1 from vault.decrypted_secrets where name = 'characters_tick_secret');
  $job$
);

-- keep cron's run history small: a 30s job writes ~2,900 rows a day
select cron.schedule(
  'character-tick-cleanup',
  '17 4 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '1 day' $job$
);
