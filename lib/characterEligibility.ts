import { CHARACTER_CONFIG, type CharacterConfig } from "@/lib/characterConfig";
import { isDemoRoomSlug } from "@/lib/config";
import type { RoomState } from "@/lib/db/types";

/**
 * Where room characters may run (FR-27.4). Pure, unit-tested
 * (scripts/characters-test.ts); the DB loader lives in lib/characters.ts.
 */

/** waiting through postgame (waiting only while the host has opened chat,
 *  because FR-3.2 keeps waiting-room chat host-only otherwise) */
export const CHARACTER_STATES: readonly RoomState[] = [
  "waiting",
  "pregame",
  "live_1h",
  "halftime",
  "live_2h",
  "extra_time",
  "postgame",
];

export type CharacterRoomFacts = {
  kind: "match" | "discussion";
  slug: string | null;
  state: RoomState;
  chatOpen: boolean;
  charactersOn: boolean;
  /** epoch ms the room last entered postgame (the stop2h / stop_et clock
   *  event), null when it never has */
  postgameAt: number | null;
  /** usernames of the room's ACCEPTED hosts */
  hostUsernames: string[];
};

/** The parts of eligibility that never change during a room's life: match
 *  room, not a demo, hosted by someone on the allowlist. Decides whether the
 *  production desk shows the Characters switch at all. */
export function isCharacterRoomType(
  room: Pick<CharacterRoomFacts, "kind" | "slug" | "hostUsernames">,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): boolean {
  if (room.kind !== "match") return false;
  if (isDemoRoomSlug(room.slug)) return false;
  const allow = new Set(cfg.hostAllowlist.map((u) => u.toLowerCase()));
  return room.hostUsernames.some((u) => allow.has(u.toLowerCase()));
}

export type EligibilityResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "globally_off"
        | "not_match"
        | "demo"
        | "host_not_allowed"
        | "toggled_off"
        | "state"
        | "waiting_chat_closed"
        | "postgame_over";
    };

/** Full check for one tick: may characters post in this room right now? */
export function characterRoomEligibility(
  room: CharacterRoomFacts,
  globalEnabled: boolean,
  now: number = Date.now(),
  cfg: CharacterConfig = CHARACTER_CONFIG,
): EligibilityResult {
  if (!globalEnabled) return { ok: false, reason: "globally_off" };
  if (room.kind !== "match") return { ok: false, reason: "not_match" };
  if (isDemoRoomSlug(room.slug)) return { ok: false, reason: "demo" };
  if (!isCharacterRoomType(room, cfg)) return { ok: false, reason: "host_not_allowed" };
  if (!room.charactersOn) return { ok: false, reason: "toggled_off" };
  if (!CHARACTER_STATES.includes(room.state)) return { ok: false, reason: "state" };
  if (room.state === "waiting" && !room.chatOpen) {
    return { ok: false, reason: "waiting_chat_closed" };
  }
  // the forgotten End Broadcast backstop. No recorded full time counts as over,
  // so a missing clock event can never leave characters running all night.
  if (
    room.state === "postgame" &&
    (room.postgameAt == null || now - room.postgameAt >= cfg.postgameMaxMin * 60_000)
  ) {
    return { ok: false, reason: "postgame_over" };
  }
  return { ok: true };
}
