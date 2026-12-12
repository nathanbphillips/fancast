/**
 * Every room-character threshold in one object (FR-27.7: "All thresholds live
 * in one config object"). Pure data, safe to import on client and server.
 * Change a number here and nowhere else.
 */
export const CHARACTER_CONFIG = {
  /** 27.4: rooms qualify only when an accepted host has one of these
   *  usernames (case-insensitive). There is no "arseradio" account (the name
   *  is reserved), so the list starts with the founder's hosting account. A
   *  host who changes username must be updated here. */
  hostAllowlist: ["nathan"] as readonly string[],

  /** rotation (founder 2026-12-05): at most this many characters per match */
  maxCharactersPerMatch: 15,

  /** 27.7 each character waits a random 45-150s between its own posts */
  minGapSec: 45,
  maxGapSec: 150,
  /** 27.7 no two characters post within this many seconds of each other */
  minSpacingSec: 8,
  /** 27.7 room cap, rolling 60s, all kinds included */
  maxMessagesPerMinute: 5,

  /** 27.7 fill the quiet: real (non-character) messages in this window */
  quietWindowSec: 180,
  /** 0..quietAllUpTo real messages: every character may be active */
  quietAllUpTo: 2,
  /** ..quietHalfUpTo: half of them; above: one, replies to listeners only */
  quietHalfUpTo: 8,

  /** 27.7 character-to-character threads stop at this depth... */
  maxThreadDepth: 2,
  /** ...and at this many character messages in a row */
  maxCharacterRun: 3,

  /** 27.8 reactions to goals/cards/penalties/VAR wait this long */
  spoilerHoldSec: 60,

  /** 27.6 at most one character question to the host per room per window */
  hostQuestionEverySec: 600,

  /** 27.5/27.10 read Bluesky when the last read is older than this */
  blueskyReadEverySec: 60,

  /** backstop for a host who forgets End Broadcast: characters stop this many
   *  minutes after the room entered postgame. `character_tick_due()` carries
   *  the same number (migration 0060); npm run test:characters fails if the two
   *  drift apart. */
  postgameMaxMin: 30,

  /** one tick plans this far ahead (matches the Supabase Cron interval) */
  tickWindowSec: 30,

  /** characters write short chat lines; questions share the 280 cap */
  maxBodyChars: 280,
} as const;

/** The config's shape with plain number fields, so tests and callers can
 *  pass a variant ({ ...CHARACTER_CONFIG, maxThreadDepth: 10 }). */
export type CharacterConfig = {
  [K in keyof typeof CHARACTER_CONFIG]: (typeof CHARACTER_CONFIG)[K] extends number
    ? number
    : (typeof CHARACTER_CONFIG)[K];
};

/** 27.4 the global kill switch. Off unless CHARACTERS_ENABLED is "true". */
export function charactersGloballyEnabled(): boolean {
  return process.env.CHARACTERS_ENABLED === "true";
}
