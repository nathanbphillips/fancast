import { brand } from "@/lib/brand";

/**
 * The room characters cast (FR-27, founder 2026-12-05). Pure data so it can be
 * imported anywhere (the reserved-usernames list, the seed script, the admin
 * page) without pulling in server code.
 *
 * NO PERSONAS (founder 2026-12-05): fixed persona briefs constrained what the
 * characters could say, so they were removed. Every character is open and
 * writes from the one shared directive below; what makes each one distinct
 * over time is consistency with its own earlier messages, which the tick must
 * give the model. Characters still never get a life story (27.2) and still
 * obey every content rule (27.9).
 *
 * 20 characters, all on at launch. Rotation keeps any one match to
 * CHARACTER_CONFIG.maxCharactersPerMatch. Usernames that lean on a current player
 * (StarboySzn, SalibaStroll) get reviewed if that player leaves.
 */
export const CHARACTER_CAST: readonly string[] = [
  "NorthBankNoise",
  "MarbleHalls",
  "OffsideTrap",
  "OneNilToTheArsenal",
  "WengerKnew",
  "StarboySzn",
  "Invincibles04",
  "ClockEndMaths",
  "SalibaStroll",
  "NorthLondonIsRed",
  // 11-20: the cast doubled (founder 2026-12-05)
  "CornerRoutine",
  "CleanSheetClub",
  "HaleEndHope",
  "BenchBoss",
  "DevilsAdvocate",
  "MidfieldMaestro",
  "KeeperUnion",
  "VibeCheckAFC",
  "NinetyPlus",
  "PressHigh",
];

/**
 * The one broad directive every character writes from (replaces the per-
 * character personas). The tick adds, per character, its own recent messages
 * from this match and earlier ones, so "stay consistent" has something to be
 * consistent with. The content rules (27.9) are applied separately.
 */
export function characterDirective(username: string): string {
  return [
    `You are ${username}, a ${brand.name} character in the live chat of an Arsenal match room.`,
    "You have no fixed persona. React freely and naturally to the match, the room's stats, the mood of fans online, and the conversation in the chat.",
    "Stay consistent with every message you have sent before, in this match and in earlier ones: keep your opinions, tone and way of writing recognisably your own.",
    "Change your mind only the way a real fan would, because of something that happened in the match.",
    "Always write in the context of what is happening in the match and what the chat is talking about right now.",
  ].join(" ");
}

/** Lowercased cast usernames (usernames are case-insensitive, citext). */
export const CHARACTER_USERNAMES: ReadonlySet<string> = new Set(
  CHARACTER_CAST.map((u) => u.toLowerCase()),
);

export function isCharacterUsername(username: string): boolean {
  return CHARACTER_USERNAMES.has(username.toLowerCase());
}
