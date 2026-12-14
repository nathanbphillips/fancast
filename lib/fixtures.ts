import type { SupabaseClient } from "@supabase/supabase-js";
import { config } from "@/lib/config";
import { acceptedHosts } from "@/lib/roomHosts";
import { flushRows, purgeUnsentRoomReminders } from "@/lib/notify/outbox";
import { enqueueRoomChange } from "@/lib/notify/producers";

/**
 * Pulls the season's Arsenal fixtures from Sportmonks (v3 football) and
 * upserts them into public.fixtures. On the first successful sync, purges
 * placeholder seed rows (id < 0). Server-only; called from /api/fixtures/sync.
 */

export type FixtureRow = {
  id: number;
  competition: string;
  home_team_id: number | null;
  away_team_id: number | null;
  kickoff_utc: string;
};

/**
 * Map a placeholder seed fixture (negative id) to its real provider
 * counterpart — but ONLY on an unambiguous single match by competition + both
 * team ids + the same UTC calendar day. Returns null otherwise: a missed
 * remap (seed kept) is the safe failure, whereas a wrong remap would point a
 * live room's broadcast at the wrong match, so we never guess. Pure +
 * exported for unit tests (M-9, audit).
 */
export function matchSeedToReal(
  seed: FixtureRow,
  real: FixtureRow[],
): number | null {
  const day = (s: string) => s.slice(0, 10); // UTC calendar day
  const hits = real.filter(
    (r) =>
      r.id > 0 &&
      r.competition === seed.competition &&
      r.home_team_id != null &&
      r.home_team_id === seed.home_team_id &&
      r.away_team_id != null &&
      r.away_team_id === seed.away_team_id &&
      day(r.kickoff_utc) === day(seed.kickoff_utc),
  );
  return hits.length === 1 ? hits[0].id : null;
}

/** Subset of the Sportmonks v3 fixture shape we consume (with the includes
 *  participants;scores;state;league;round). Parsed defensively. */
type SmNamed = { name?: string | null };
export type SmParticipant = {
  id: number;
  name?: string | null;
  meta?: { location?: "home" | "away" | string };
};
export type SmScore = {
  description?: string | null;
  score?: { goals?: number | null; participant?: "home" | "away" | string };
};
export type SmFixture = {
  id: number;
  league_id: number;
  round_id?: number | null;
  starting_at?: string | null; // "YYYY-MM-DD HH:MM:SS" in UTC
  participants?: SmParticipant[];
  scores?: SmScore[];
  state?: { state?: string; short_name?: string | null; name?: string | null };
  league?: SmNamed;
  round?: SmNamed;
};

/** Sportmonks gives "YYYY-MM-DD HH:MM:SS" in UTC; normalize to ISO. */
function smStartingAtToIso(s?: string | null): string {
  if (!s) return new Date(0).toISOString();
  const base = s.includes("T") ? s : s.replace(" ", "T");
  const d = new Date(base.endsWith("Z") ? base : `${base}Z`);
  return Number.isNaN(d.getTime()) ? new Date(0).toISOString() : d.toISOString();
}

/** Map one Sportmonks v3 fixture to a `fixtures` table row. Pure + exported
 *  for unit tests; tolerates missing includes (TBD teams, null scores). */
export function mapSportmonksFixture(f: SmFixture, seasonYear: number) {
  const home = f.participants?.find((p) => p.meta?.location === "home");
  const away = f.participants?.find((p) => p.meta?.location === "away");
  const current = (f.scores ?? []).filter((s) => s.description === "CURRENT");
  const goalsFor = (loc: "home" | "away") =>
    current.find((s) => s.score?.participant === loc)?.score?.goals ?? null;
  return {
    id: f.id,
    sportmonks_fixture_id: f.id,
    source: "sportmonks",
    league_id: f.league_id,
    season: seasonYear,
    competition: f.league?.name ?? "Football",
    round: f.round?.name ?? "",
    home_team: home?.name ?? "TBD",
    away_team: away?.name ?? "TBD",
    home_team_id: home?.id ?? null,
    away_team_id: away?.id ?? null,
    kickoff_utc: smStartingAtToIso(f.starting_at),
    status: f.state?.short_name ?? f.state?.state ?? "NS",
    home_score: goalsFor("home"),
    away_score: goalsFor("away"),
    updated_at: new Date().toISOString(),
  };
}

/** Statuses that mean "no longer happening on this date" (Sportmonks short
 *  codes vary; match defensively). */
function isPostponedStatus(status: string): boolean {
  return /^(POSTP|PST|CANC|CANCL|ABAN|SUSP)/i.test(status);
}

type RoomChange = { roomId: string; slug: string; matchLabel: string; change: string };
type SyncedFixture = {
  id: number;
  home_team: string;
  away_team: string;
  kickoff_utc: string;
  status: string;
};

/**
 * Scheduled rooms follow their fixture (FR-19.6): a new kickoff moves
 * scheduled_kickoff and broadcast_start by the same amount, so the host's lead
 * time holds, and a postponed fixture flags its rooms.
 *
 * Each ROOM is compared with its fixture, never this run's fixtures with the
 * last run's. The old way saw a move exactly once, so a run that died after
 * saving the fixtures left the room on the old day for good (Crystal Palace
 * away, December 2026). Now the next run picks it up.
 *
 * Two runs can overlap (daily cron + a page visit). The update only lands if
 * the room is still as it was read, so a room is never moved twice and only
 * one run reports the change.
 */
export async function moveRoomsToFixtures(
  service: SupabaseClient,
  fixtures: SyncedFixture[],
): Promise<{ changes: RoomChange[]; movedRooms: number; postponedRooms: number }> {
  const changes: RoomChange[] = [];
  let movedRooms = 0;
  let postponedRooms = 0;

  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const { data: rooms, error } = await service
    .from("rooms")
    .select("id, slug, fixture_id, scheduled_kickoff, broadcast_start, postponed")
    .eq("state", "scheduled")
    .in("fixture_id", [...byId.keys()])
    .returns<
      {
        id: string;
        slug: string;
        fixture_id: number;
        scheduled_kickoff: string;
        broadcast_start: string | null;
        postponed: boolean;
      }[]
    >();
  if (error) console.error("rooms not checked against fixtures:", error.message);

  for (const room of rooms ?? []) {
    const fixture = byId.get(room.fixture_id);
    if (!fixture) continue;
    const nowPostponed = isPostponedStatus(fixture.status);
    const flagChanged = nowPostponed !== room.postponed;
    const kickoffMs = new Date(fixture.kickoff_utc).getTime();
    const deltaMs = kickoffMs - new Date(room.scheduled_kickoff).getTime();
    // a fixture with no date yet maps to 1970: never a time to move a room to
    const moved = kickoffMs > 0 && deltaMs !== 0;
    if (!moved && !flagChanged) continue;

    const broadcastMs =
      moved && room.broadcast_start
        ? new Date(room.broadcast_start).getTime() + deltaMs
        : null;

    // pending reminders move too (FR-21.4), floored at now so a fixture pulled
    // earlier than the lead time still fires promptly. Before the room itself:
    // if this run dies in between, the room still differs and is redone.
    if (broadcastMs !== null) {
      const leads = [
        ["pre_start_reminder", 15],
        ["rsvp_reminder", 30],
      ] as const;
      for (const [type, minutes] of leads) {
        await service
          .from("notifications_outbox")
          .update({
            due_at: new Date(Math.max(Date.now(), broadcastMs - minutes * 60_000)).toISOString(),
          })
          .eq("room_id", room.id)
          .eq("type", type)
          .is("sent_at", null);
      }
    }

    const { data: updated, error: updateError } = await service
      .from("rooms")
      .update({
        postponed: nowPostponed,
        ...(moved ? { scheduled_kickoff: new Date(kickoffMs).toISOString() } : {}),
        ...(broadcastMs !== null
          ? { broadcast_start: new Date(broadcastMs).toISOString() }
          : {}),
      })
      .eq("id", room.id)
      .eq("state", "scheduled")
      .eq("scheduled_kickoff", room.scheduled_kickoff)
      .eq("postponed", room.postponed)
      .select("id");
    if (updateError) {
      console.error("room not moved with its fixture:", room.slug, updateError.message);
      continue;
    }
    if (!updated?.length) continue; // another run got there first

    const change = {
      roomId: room.id,
      slug: room.slug,
      matchLabel: `${fixture.home_team} vs ${fixture.away_team}`,
    };
    if (flagChanged && nowPostponed) {
      postponedRooms++;
      changes.push({ ...change, change: "postponed" });
    }
    if (moved) {
      movedRooms++;
      changes.push({ ...change, change: "moved" });
    }
  }
  return { changes, movedRooms, postponedRooms };
}

export async function syncFixtures(
  service: SupabaseClient,
  opts: { notify?: boolean } = {},
) {
  const token = process.env.SPORTMONKS_API_TOKEN;
  if (!token) {
    return { ok: false as const, reason: "SPORTMONKS_API_TOKEN not configured" };
  }
  const base =
    process.env.SPORTMONKS_BASE ?? "https://api.sportmonks.com/v3/football";

  // FR-19.5 (2026-07-03): league-wide EPL, last week (fresh results) through
  // today + 120 days (the picker horizon). The league filter replaces the old
  // Arsenal-only team path. Sportmonks caps a `between` range at 100 days, so
  // the window is fetched in <=95-day chunks.
  const DAY_MS = 24 * 60 * 60 * 1000;
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const windowStart = Date.now() - 7 * DAY_MS;
  const windowEnd = Date.now() + 120 * DAY_MS;
  const include = "participants;scores;state;league;round";

  const fixtures: SmFixture[] = [];
  for (
    let chunkStart = windowStart;
    chunkStart < windowEnd;
    chunkStart += 95 * DAY_MS
  ) {
    const chunkEnd = Math.min(chunkStart + 95 * DAY_MS, windowEnd);
    for (let page = 1; page <= 20; page++) {
      const url =
        `${base}/fixtures/between/${day(chunkStart)}/${day(chunkEnd)}` +
        `?include=${include}&filters=fixtureLeagues:${config.premierLeagueId}` +
        `&per_page=50&page=${page}`;
      // token via the Authorization header keeps it out of URLs/logs
      const res = await fetch(url, {
        headers: { Authorization: token },
        cache: "no-store",
      });
      if (!res.ok) {
        return {
          ok: false as const,
          reason: `Sportmonks responded ${res.status}`,
        };
      }
      const payload = (await res.json()) as {
        data?: SmFixture[];
        pagination?: { has_more?: boolean };
      };
      fixtures.push(...(payload.data ?? []));
      if (!payload.pagination?.has_more) break;
    }
  }
  if (fixtures.length === 0) {
    return { ok: false as const, reason: "Sportmonks returned no fixtures" };
  }

  // Dedupe by fixture id: Sportmonks between-windows are INCLUSIVE on both
  // ends, so the 95-day chunk boundary day lands in two chunks and the same
  // fixture arrives twice - Postgres then rejects the whole upsert with
  // "ON CONFLICT DO UPDATE command cannot affect row a second time". This
  // silently killed the daily sync on any day with an EPL fixture exactly on
  // the boundary date (found 2026-09-01: the Villa result never landed).
  const rows = [
    ...new Map(
      fixtures.map((f) => [f.id, mapSportmonksFixture(f, config.season)] as const),
    ).values(),
  ];

  const { error } = await service.from("fixtures").upsert(rows);
  if (error) {
    return { ok: false as const, reason: error.message };
  }

  // FR-19.6: rooms follow their fixture to its new time or postponed state
  const { changes, movedRooms, postponedRooms } = await moveRoomsToFixtures(service, rows);

  // notify each affected room's hosts + RSVP holders (FR-19.6). ONLY from the
  // serialized daily cron (opts.notify): the opportunistic page-triggered sync
  // can run concurrently for two visitors, which would double-diff and
  // double-notify the same move (adversarial review 2026-07-03). The cache
  // refresh + room-time shifts above are idempotent and run either way.
  for (const c of opts.notify ? changes : []) {
    const hosts = await acceptedHosts(service, c.roomId);
    const { data: rsvps } = await service
      .from("room_rsvps")
      .select("user_id")
      .eq("room_id", c.roomId);
    const recipients = [
      ...new Set([
        ...hosts.map((h) => h.user_id),
        ...(rsvps ?? []).map((r) => r.user_id as string),
      ]),
    ];
    const ids = await enqueueRoomChange(service, {
      roomId: c.roomId,
      recipientIds: recipients,
      payload: { matchLabel: c.matchLabel, roomSlug: c.slug, change: c.change },
    });
    await flushRows(service, ids);
  }

  // real data is in — clean up the dev seeds (id < 0). A room may have been
  // opened against a seed before this first sync; the FK is ON DELETE NO ACTION
  // (migration 0014), so a blind delete would error and — when the result is
  // swallowed — leave seeds lingering forever (M-9, audit). Remap any
  // referencing room to its real fixture first, then delete only the seeds
  // nothing references, and surface a delete failure instead of faking success.
  const { data: seeds } = await service
    .from("fixtures")
    .select("id, competition, home_team_id, away_team_id, kickoff_utc")
    .lt("id", 0);
  const { data: referenced } = await service
    .from("rooms")
    .select("fixture_id")
    .lt("fixture_id", 0);
  const refIds = new Set((referenced ?? []).map((r) => r.fixture_id as number));
  const unremapped: number[] = [];
  for (const seed of (seeds ?? []) as FixtureRow[]) {
    if (!refIds.has(seed.id)) continue;
    const realId = matchSeedToReal(seed, rows as unknown as FixtureRow[]);
    if (realId == null) {
      unremapped.push(seed.id); // ambiguous/no match — keep the seed + its room
      continue;
    }
    const { error: remapErr } = await service
      .from("rooms")
      .update({ fixture_id: realId })
      .eq("fixture_id", seed.id);
    if (remapErr) unremapped.push(seed.id);
  }

  let del = service.from("fixtures").delete().lt("id", 0);
  if (unremapped.length) {
    del = del.not("id", "in", `(${unremapped.join(",")})`);
  }
  const { error: delErr } = await del;
  if (delErr) {
    return { ok: false as const, reason: `seed purge failed: ${delErr.message}` };
  }

  return {
    ok: true as const,
    count: rows.length,
    unremapped,
    movedRooms,
    postponedRooms,
  };
}

/**
 * No-show expiry (FR-19.7): a scheduled room never opened is auto-canceled once
 * BOTH its kickoff and its host-set show start are more than 2h past, so a
 * custom/post-match room whose show starts well after kickoff is not swept
 * before it can open (review 2026-07-06). Runs from the daily cron; cheap
 * enough to also ride opportunistic syncs.
 */
export async function sweepNoShowRooms(service: SupabaseClient) {
  const cutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const { data, error } = await service
    .from("rooms")
    .update({ state: "canceled" })
    .eq("state", "scheduled")
    .lt("scheduled_kickoff", cutoff)
    // broadcast_start is null for rooms that never set one; otherwise it must
    // also be 2h past. or() spans BOTH conditions, so kickoff+2h alone is not
    // enough when a later show start is set.
    .or(`broadcast_start.is.null,broadcast_start.lt.${cutoff}`)
    .select("id");
  if (error) return { ok: false as const, reason: error.message };
  // canceled rooms' pending reminders must not fire (review 2026-07-06)
  for (const r of data ?? []) {
    await purgeUnsentRoomReminders(service, r.id as string);
  }
  return { ok: true as const, canceled: data?.length ?? 0 };
}
