/** Unit tests for match data following the listener's sync delay (A5, B2).
 *  Run: npm run test:sync */
import assert from "node:assert/strict";
import { deriveClock, formatClock, type ClockEventInput } from "@/lib/clock";
import {
  clockEventsUntil,
  matchDataDelay,
  pruneLog,
  stateAfterEvents,
  valueAt,
  type Stamped,
} from "@/lib/syncDelay";

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}: ${(e as Error).message}`);
  }
}

const S = 1000;
const KO = Date.parse("2026-12-12T15:00:00Z");
const ev = (action: ClockEventInput["action"], atMs: number, offset = 0): ClockEventInput => ({
  action,
  server_ts: new Date(atMs).toISOString(),
  offset_seconds: offset,
});
const listener = {
  isHost: false,
  ended: false,
  radioActive: false,
  onAir: false,
  syncSupported: true,
  syncRequested: 40,
};

test("a listener's data follows the delay they set", () => {
  assert.equal(matchDataDelay(listener), 40);
  assert.equal(matchDataDelay({ ...listener, syncRequested: 0 }), 0);
  assert.equal(matchDataDelay({ ...listener, syncRequested: 500 }), 90);
});
test("hosts, radio, callers on air and ended shows are in real time", () => {
  for (const over of [{ isHost: true }, { radioActive: true }, { onAir: true }, { syncSupported: false }, { ended: true }]) {
    assert.equal(matchDataDelay({ ...listener, ...over }), 0, JSON.stringify(over));
  }
});
test("a goal shows only once the delay has passed", () => {
  const log: Stamped<string>[] = [
    { at: KO, value: "0-0" },
    { at: KO + 600 * S, value: "1-0" },
  ];
  const shownAt = (now: number) => valueAt(log, now - 40 * S)?.value;
  assert.equal(shownAt(KO + 600 * S), "0-0");
  assert.equal(shownAt(KO + 639 * S), "0-0");
  assert.equal(shownAt(KO + 640 * S), "1-0");
});
test("nothing old enough yet means nothing to show, not the newest value", () => {
  assert.equal(valueAt([{ at: KO, value: "1-0" }], KO + 10 * S - 40 * S), null);
});
test("old values are dropped, but never one a 90s delay still needs", () => {
  const log = Array.from({ length: 40 }, (_, i) => ({ at: KO + i * 15 * S, value: i }));
  const now = KO + 39 * 15 * S;
  const kept = pruneLog(log, now);
  assert.ok(kept.length < 10, `${kept.length}`);
  for (const d of [0, 15, 40, 90]) {
    assert.deepEqual(valueAt(kept, now - d * S), valueAt(log, now - d * S));
  }
});
test("the clock reads what the listener hears, across half-time", () => {
  const events = [ev("start1h", KO), ev("stop1h", KO + 46 * 60 * S)];
  const at = (now: number) => {
    const then = now - 40 * S;
    const d = deriveClock(clockEventsUntil(events, then), then);
    return d.running ? formatClock(d.elapsedSeconds) : null;
  };
  assert.equal(at(KO + 20 * S), null); // not kicked off yet on their feed
  assert.equal(at(KO + 10 * 60 * S), "9:20");
  assert.equal(at(KO + 46 * 60 * S + 10 * S), "45:30"); // still playing for them
  assert.equal(at(KO + 46 * 60 * S + 40 * S), null);
});
test("the stage word waits with the clock", () => {
  const events = [ev("start1h", KO), ev("adjust", KO + 60 * S, 2), ev("stop1h", KO + 2700 * S)];
  const stage = (now: number) => stateAfterEvents("halftime", clockEventsUntil(events, now - 40 * S));
  assert.equal(stage(KO + 2710 * S), "live_1h");
  assert.equal(stage(KO + 2740 * S), "halftime");
  assert.equal(stateAfterEvents("live_1h", []), "pregame");
  // stages the clock does not drive are left alone
  for (const s of ["waiting", "pregame", "wrapped"] as const) assert.equal(stateAfterEvents(s, events), s);
});

console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
