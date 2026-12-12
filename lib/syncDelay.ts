import type { ClockEventInput } from "@/lib/clock";
import type { RoomState } from "@/lib/db/types";

/**
 * Match data follows the listener's sync delay (founder 2026-12-12). Someone
 * who set the commentary 40 seconds back to match their own feed must not see
 * a goal on the scoreboard 40 seconds before they hear it, so the score, goal
 * lines, stats and clock are all shown as they stood that long ago. Pure and
 * unit-tested (npm run test:sync); the React side is lib/hooks/useDelayed.ts.
 */

/** the longest delay the audio buffer allows (ring-delay-worklet.js) */
export const MAX_SYNC_DELAY_S = 90;

/**
 * How many seconds behind live this person's match data should be.
 * - The delay they asked for, also before playback starts and while the buffer
 *   is still filling: until then the audio is further ahead than their feed,
 *   and the score must not be.
 * - 0 when the delay is not applied to what they hear: a host, radio mode, a
 *   caller on air (snapped to live), or a browser without the sync buffer.
 * - 0 once the show has ended: there is nothing left to give away.
 */
export function matchDataDelay(a: {
  isHost: boolean;
  ended: boolean;
  radioActive: boolean;
  onAir: boolean;
  syncSupported: boolean;
  syncRequested: number;
}): number {
  if (a.isHost || a.ended || a.radioActive || a.onAir || !a.syncSupported) return 0;
  return Math.min(MAX_SYNC_DELAY_S, Math.max(0, a.syncRequested));
}

/** The clock events that had happened by `atMs`. */
export function clockEventsUntil(events: ClockEventInput[], atMs: number): ClockEventInput[] {
  return events.filter((e) => Date.parse(e.server_ts) <= atMs);
}

const STATE_AFTER: Partial<Record<ClockEventInput["action"], RoomState>> = {
  start1h: "live_1h",
  stop1h: "halftime",
  start2h: "live_2h",
  stop2h: "postgame",
  start_et: "extra_time",
  stop_et: "postgame",
};
const MATCH_STATES: readonly RoomState[] = ["live_1h", "halftime", "live_2h", "extra_time", "postgame"];

/** The stage of the match at that earlier moment, from the events up to then.
 *  Only the stages the clock drives move; before kick-off and after the show
 *  ends the room's own state stands. */
export function stateAfterEvents(state: RoomState, eventsUntil: ClockEventInput[]): RoomState {
  if (!MATCH_STATES.includes(state)) return state;
  const last = eventsUntil
    .filter((e) => STATE_AFTER[e.action])
    .sort((a, b) => a.server_ts.localeCompare(b.server_ts))
    .pop();
  return last ? STATE_AFTER[last.action]! : "pregame";
}

export type Stamped<T> = { at: number; value: T };

/** The newest value that had already arrived by `atMs`, or null. `log` is in
 *  arrival order. */
export function valueAt<T>(log: Stamped<T>[], atMs: number): Stamped<T> | null {
  for (let i = log.length - 1; i >= 0; i--) if (log[i].at <= atMs) return log[i];
  return null;
}

/** Drop values no allowed delay can still need. */
export function pruneLog<T>(log: Stamped<T>[], nowMs: number): Stamped<T>[] {
  const oldestNeeded = valueAt(log, nowMs - (MAX_SYNC_DELAY_S + 5) * 1000);
  return oldestNeeded ? log.slice(log.indexOf(oldestNeeded)) : log;
}
