import type { SupabaseClient } from "@supabase/supabase-js";
import { CHARACTER_CONFIG, charactersGloballyEnabled } from "@/lib/characterConfig";
import {
  CHARACTER_STATES,
  characterRoomEligibility,
  type CharacterRoomFacts,
} from "@/lib/characterEligibility";
import type { RoomState } from "@/lib/db/types";

/**
 * THE room-character check (FR-27.3): every count that must leave characters
 * out routes through here in app code, and through `public.is_character(uid)`
 * (migration 0055) in SQL, the way host checks route through isRoomHost.
 * Characters never count toward fan score, vote weight, activity numbers,
 * listener counts, roster, RSVPs, followers or matches attended.
 */
export async function isCharacter(
  service: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data } = await service
    .from("profiles")
    .select("is_character")
    .eq("user_id", userId)
    .maybeSingle<{ is_character: boolean }>();
  return data?.is_character === true;
}

/**
 * The room's character line-up (rotation, founder 2026-12-05): at most
 * CHARACTER_CONFIG.maxCharactersPerMatch, fixed for the whole match, created
 * on first call from the switched-on characters who sat out longest
 * (migration 0056). Only characters in this list may post in the room; the
 * sender still checks `characters.active`, since a switch can flip mid-match.
 */
export async function ensureRoomLineup(
  service: SupabaseClient,
  roomId: string,
): Promise<string[]> {
  const { data, error } = await service.rpc("ensure_room_character_lineup", {
    room: roomId,
    max_per_match: CHARACTER_CONFIG.maxCharactersPerMatch,
  });
  if (error) throw new Error(`character line-up: ${error.message}`);
  return (data ?? []) as string[];
}

/** The ids of every character profile, for filtering a batch of rows. */
export async function characterUserIds(
  service: SupabaseClient,
): Promise<Set<string>> {
  const { data } = await service
    .from("profiles")
    .select("user_id")
    .eq("is_character", true);
  return new Set((data ?? []).map((r) => r.user_id as string));
}

/** Accepted host usernames for a set of rooms, keyed by room id. */
async function hostUsernamesByRoom(
  service: SupabaseClient,
  roomIds: string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (roomIds.length === 0) return out;
  const { data } = await service
    .from("room_hosts")
    .select("room_id, host:profiles!room_hosts_user_id_fkey(username)")
    .in("room_id", roomIds)
    .eq("status", "accepted");
  for (const r of data ?? []) {
    const username = (r.host as unknown as { username: string } | null)?.username;
    if (!username) continue;
    const list = out.get(r.room_id as string) ?? [];
    list.push(username);
    out.set(r.room_id as string, list);
  }
  return out;
}

/** One room with everything the eligibility check needs except its hosts. The
 *  full-time event rides along: it is when the room entered postgame. */
const ROOM_FACTS = "id, kind, slug, state, chat_open, characters_on, clock_events(server_ts)";
const FULL_TIME_ACTIONS = ["stop2h", "stop_et"];

type RoomFactsRow = {
  id: string;
  kind: "match" | "discussion";
  slug: string | null;
  state: RoomState;
  chat_open: boolean;
  characters_on: boolean;
  clock_events: { server_ts: string }[];
};

function toFacts(
  room: RoomFactsRow,
  hostUsernames: string[],
): CharacterRoomFacts & { id: string } {
  const fullTime = room.clock_events[0]?.server_ts;
  return {
    id: room.id,
    kind: room.kind,
    slug: room.slug,
    state: room.state,
    chatOpen: room.chat_open,
    charactersOn: room.characters_on,
    postgameAt: fullTime ? Date.parse(fullTime) : null,
    hostUsernames,
  };
}

/** Facts for one room, for the eligibility check and the desk switch. */
export async function loadCharacterRoomFacts(
  service: SupabaseClient,
  roomId: string,
): Promise<(CharacterRoomFacts & { id: string }) | null> {
  const { data: room } = await service
    .from("rooms")
    .select(ROOM_FACTS)
    .eq("id", roomId)
    .in("clock_events.action", FULL_TIME_ACTIONS)
    .order("server_ts", { referencedTable: "clock_events", ascending: false })
    .limit(1, { referencedTable: "clock_events" })
    .maybeSingle<RoomFactsRow>();
  if (!room) return null;
  const hosts = await hostUsernamesByRoom(service, [room.id]);
  return toFacts(room, hosts.get(room.id) ?? []);
}

/**
 * Every room where characters may post right now (FR-27.4). Cheap when
 * nothing is live: one indexed query on state, then nothing. The tick calls
 * this first and returns at once on an empty list.
 */
export async function loadEligibleCharacterRooms(
  service: SupabaseClient,
): Promise<(CharacterRoomFacts & { id: string })[]> {
  const globalEnabled = charactersGloballyEnabled();
  if (!globalEnabled) return [];
  const { data: rooms } = await service
    .from("rooms")
    .select(ROOM_FACTS)
    .eq("kind", "match")
    .eq("characters_on", true)
    .in("state", [...CHARACTER_STATES])
    .in("clock_events.action", FULL_TIME_ACTIONS)
    .order("server_ts", { referencedTable: "clock_events", ascending: false })
    .limit(1, { referencedTable: "clock_events" })
    .returns<RoomFactsRow[]>();
  if (!rooms || rooms.length === 0) return [];
  const hosts = await hostUsernamesByRoom(
    service,
    rooms.map((r) => r.id),
  );
  return rooms
    .map((r) => toFacts(r, hosts.get(r.id) ?? []))
    .filter((r) => characterRoomEligibility(r, globalEnabled).ok);
}
