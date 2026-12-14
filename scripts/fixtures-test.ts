/** Unit tests for the seed->real fixture matcher (audit M-9) and for rooms
 *  following their fixture to a new time (FR-19.6). npm run test:fixtures */
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchSeedToReal, moveRoomsToFixtures, type FixtureRow } from "../lib/fixtures";

let failures = 0;
function eq(name: string, got: number | null, want: number | null) {
  const ok = got === want;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${got}, want ${want}`}`);
  if (!ok) failures++;
}

const seed: FixtureRow = { id: -1, competition: "Premier League", home_team_id: 42, away_team_id: 50, kickoff_utc: "2026-08-15T14:00:00+00:00" };
const real: FixtureRow[] = [
  { id: 1001, competition: "Premier League", home_team_id: 42, away_team_id: 50, kickoff_utc: "2026-08-15T16:30:00+00:00" }, // same day, later KO
  { id: 1002, competition: "Premier League", home_team_id: 50, away_team_id: 42, kickoff_utc: "2026-08-15T16:30:00+00:00" }, // reverse fixture
  { id: 1003, competition: "FA Cup", home_team_id: 42, away_team_id: 50, kickoff_utc: "2026-08-15T16:30:00+00:00" }, // diff competition
];

eq("exact single match (same day, both team ids, competition)", matchSeedToReal(seed, real), 1001);
eq("different calendar day -> null", matchSeedToReal({ ...seed, kickoff_utc: "2026-08-16T14:00:00+00:00" }, real), null);
eq("home/away reversed -> null", matchSeedToReal({ ...seed, home_team_id: 50, away_team_id: 42 }, [real[1]]), 1002); // reversed seed matches reversed real
eq("teams swapped vs a same-order real -> null", matchSeedToReal({ ...seed, home_team_id: 50, away_team_id: 42 }, [real[0]]), null);
eq("different competition -> null", matchSeedToReal({ ...seed, competition: "Carabao Cup" }, real), null);
eq("null team ids -> null", matchSeedToReal({ ...seed, home_team_id: null }, real), null);
eq("no real counterpart -> null", matchSeedToReal(seed, []), null);

// ambiguity: two real rows matching the same key -> null (never guess)
const dup: FixtureRow[] = [real[0], { ...real[0], id: 9999 }];
eq("ambiguous double match -> null", matchSeedToReal(seed, dup), null);

// ---- rooms follow their fixture (FR-19.6)

type Row = Record<string, unknown>;

/** Just enough of the database: two tables, equality filters, real updates. */
function fakeDb(tables: Record<string, Row[]>) {
  const hooks = { beforeRoomUpdate: () => {}, failRoomUpdate: false };
  const service = {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      let patch: Row | null = null;
      const run = () => {
        if (patch && table === "rooms") {
          if (hooks.failRoomUpdate) return { data: null, error: { message: "connection lost" } };
          hooks.beforeRoomUpdate();
        }
        const hits = tables[table].filter((r) => tests.every((t) => t(r)));
        if (patch) hits.forEach((r) => Object.assign(r, patch));
        return { data: hits.map((r) => ({ ...r })), error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        returns: () => q,
        update: (p: Row) => ((patch = p), q),
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), q),
        then: (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { service, hooks };
}

const at = (s: string) => new Date(s).toISOString();
const palace = (o: Row = {}) => ({
  id: "r1", slug: "crystal-palace-vs-arsenal", fixture_id: 7, state: "scheduled", postponed: false,
  scheduled_kickoff: at("2026-12-26T15:00:00Z"), broadcast_start: at("2026-12-26T14:45:00Z"), ...o,
});
const fixture = (kickoff: string, status = "NS") => ({
  id: 7, home_team: "Crystal Palace", away_team: "Arsenal", kickoff_utc: at(kickoff), status,
});
const moved = fixture("2026-12-27T19:00:00Z");

async function roomMoves() {
  const same = (name: string, got: unknown, want: unknown) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
    if (!ok) failures++;
  };
  const times = (r: Row) => [r.scheduled_kickoff, r.broadcast_start];
  const newTimes = [at("2026-12-27T19:00:00Z"), at("2026-12-27T18:45:00Z")];

  // the Palace case: the fixture was already saved with its new time
  let rooms = [palace()];
  let outbox: Row[] = [
    { room_id: "r1", type: "pre_start_reminder", sent_at: null, due_at: "old" },
    { room_id: "r1", type: "rsvp_reminder", sent_at: null, due_at: "old" },
    { room_id: "r1", type: "rsvp_reminder", sent_at: "sent", due_at: "old" },
  ];
  let db = fakeDb({ rooms, notifications_outbox: outbox });
  let res = await moveRoomsToFixtures(db.service, [moved]);
  same("a room left on an old time is moved", times(rooms[0]), newTimes);
  same("and reported once as moved", res.changes.map((c) => c.change), ["moved"]);
  same("unsent reminders move, sent ones do not", outbox.map((o) => o.due_at), [at("2026-12-27T18:30:00Z"), at("2026-12-27T18:15:00Z"), "old"]);
  res = await moveRoomsToFixtures(db.service, [moved]);
  same("a second run changes and reports nothing", [times(rooms[0]), res.changes], [newTimes, []]);

  // the host's own start (here 45 min before) is kept
  rooms = [palace({ broadcast_start: at("2026-12-26T14:15:00Z") })];
  await moveRoomsToFixtures(fakeDb({ rooms, notifications_outbox: [] }).service, [moved]);
  same("the host's lead time is kept", times(rooms[0])[1], at("2026-12-27T18:15:00Z"));

  // a run that dies at the room update leaves it for the next one
  rooms = [palace()];
  outbox = [];
  db = fakeDb({ rooms, notifications_outbox: outbox });
  db.hooks.failRoomUpdate = true;
  const log = console.error;
  console.error = () => {};
  res = await moveRoomsToFixtures(db.service, [moved]);
  console.error = log;
  same("a failed update is not reported as a move", res.changes, []);
  db.hooks.failRoomUpdate = false;
  await moveRoomsToFixtures(db.service, [moved]);
  same("the next run moves it", times(rooms[0]), newTimes);

  // two runs at once: the other one moves the room between our read and write
  rooms = [palace()];
  db = fakeDb({ rooms, notifications_outbox: [] });
  db.hooks.beforeRoomUpdate = () => {
    Object.assign(rooms[0], { scheduled_kickoff: newTimes[0], broadcast_start: newTimes[1] });
  };
  res = await moveRoomsToFixtures(db.service, [moved]);
  same("two runs at once move it once", [times(rooms[0]), res.changes], [newTimes, []]);

  // postponed, then given a new date
  rooms = [palace()];
  db = fakeDb({ rooms, notifications_outbox: [] });
  const old = times(rooms[0]);
  res = await moveRoomsToFixtures(db.service, [fixture("2026-12-26T15:00:00Z", "POSTP")]);
  same("postponed: flagged, time kept, reported", [rooms[0].postponed, times(rooms[0]), res.changes.map((c) => c.change)], [true, old, ["postponed"]]);
  res = await moveRoomsToFixtures(db.service, [moved]);
  same("new date: unflagged and moved", [rooms[0].postponed, times(rooms[0]), res.changes.map((c) => c.change)], [false, newTimes, ["moved"]]);

  // things that must not move
  rooms = [palace()];
  db = fakeDb({ rooms, notifications_outbox: [] });
  await moveRoomsToFixtures(db.service, [{ ...moved, kickoff_utc: new Date(0).toISOString() }]);
  same("a fixture with no date never moves a room to 1970", times(rooms[0]), old);
  rooms = [palace({ state: "waiting" }), palace({ id: "r2", fixture_id: 8 })];
  await moveRoomsToFixtures(fakeDb({ rooms, notifications_outbox: [] }).service, [moved]);
  same("open rooms and other fixtures' rooms are left alone", rooms.map(times), [old, old]);
}

void roomMoves().then(() => {
  console.log(failures === 0 ? "\nALL FIXTURE TESTS PASSED" : `\n${failures} TEST(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
});
