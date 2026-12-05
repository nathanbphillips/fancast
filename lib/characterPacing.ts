import { CHARACTER_CONFIG, type CharacterConfig } from "@/lib/characterConfig";

/**
 * Room-character pacing (FR-27.6/27.7/27.8). Pure functions only: the tick
 * gathers the facts, these decide. Unit-tested in scripts/characters-test.ts.
 * All times are epoch milliseconds; every threshold comes from CHARACTER_CONFIG.
 */

// ------------------------------------------------------------ fill the quiet

export type QuietTier = "all" | "half" | "one";

/** 27.7: real (non-character) messages in the last 3 minutes decide how many
 *  characters may be active. */
export function quietTier(
  realMessagesInWindow: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): QuietTier {
  if (realMessagesInWindow <= cfg.quietAllUpTo) return "all";
  if (realMessagesInWindow <= cfg.quietHalfUpTo) return "half";
  return "one";
}

/** How many distinct characters may be active for a tier. */
export function activeSlots(tier: QuietTier, lineupSize: number): number {
  if (lineupSize <= 0) return 0;
  if (tier === "all") return lineupSize;
  if (tier === "half") return Math.max(1, Math.ceil(lineupSize / 2));
  return 1;
}

// ------------------------------------------------------------ per-character gap

/** A stable pseudo-random number in [0, 1) from a string (FNV-1a). The gap
 *  must not be re-rolled every tick, or short gaps would win far more often
 *  than the 45-150s spread intends. */
function unitHash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0x100000000;
}

/** 27.7: this character's wait after its last post, 45-150s, uneven but
 *  fixed for that post (derived from character + last post time). */
export function characterGapMs(
  userId: string,
  lastPostedAt: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number {
  const span = cfg.maxGapSec - cfg.minGapSec;
  return Math.round((cfg.minGapSec + unitHash(`${userId}:${lastPostedAt}`) * span) * 1000);
}

/** When this character may next post anywhere (null last post = now). */
export function characterReadyAt(
  userId: string,
  lastPostedAt: number | null,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number {
  if (lastPostedAt == null) return 0;
  return lastPostedAt + characterGapMs(userId, lastPostedAt, cfg);
}

// ------------------------------------------------------------ room budget

export type RoomPost = { userId: string; at: number };

/** 27.7 room cap: how many more character messages fit in the rolling 60s
 *  window right now (replies and host questions included). */
export function roomCapRemaining(
  roomPosts: RoomPost[],
  now: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number {
  const inWindow = roomPosts.filter((p) => p.at > now - 60_000 && p.at <= now).length;
  return Math.max(0, cfg.maxMessagesPerMinute - inWindow);
}

// ------------------------------------------------------------ who may speak

export type LineupMember = {
  userId: string;
  /** characters.active: a switch-off mid-match stops the character */
  active: boolean;
  /** last post anywhere (characters.last_posted_at), null if never */
  lastPostedAt: number | null;
};

export type Speaker = {
  userId: string;
  /** "listener_reply_only" in the busiest tier (27.7: 9+ real messages) */
  mode: "any" | "listener_reply_only";
};

export type SpeakerDecision = {
  tier: QuietTier;
  /** characters allowed to post in this tick, best candidates first. The
   *  tick may use fewer; it must not exceed `budget` messages. */
  speakers: Speaker[];
  /** messages this tick may send in total (room cap and 8s spacing) */
  budget: number;
};

/**
 * 27.7: who is due to speak in this room right now.
 * - only line-up members who are switched on and past their own 45-150s gap;
 * - at most activeSlots(tier) distinct characters active in the quiet window,
 *   where characters who already spoke recently keep their places first;
 * - the busiest tier allows one character, replies to listeners only;
 * - budget = what the rolling-60s cap and the 8s spacing leave for one tick.
 */
export function dueSpeakers(
  input: {
    now: number;
    lineup: LineupMember[];
    /** this room's character posts, newest last, covering the quiet window */
    roomPosts: RoomPost[];
    realMessagesInWindow: number;
  },
  cfg: CharacterConfig = CHARACTER_CONFIG,
): SpeakerDecision {
  const { now, lineup, roomPosts } = input;
  const tier = quietTier(input.realMessagesInWindow, cfg);
  const slots = activeSlots(tier, lineup.length);

  const capLeft = roomCapRemaining(roomPosts, now, cfg);
  const perTick = Math.floor((cfg.tickWindowSec * 1000) / (cfg.minSpacingSec * 1000)) + 1;
  const budget = Math.min(capLeft, perTick);
  if (budget === 0 || slots === 0) return { tier, speakers: [], budget: 0 };

  // incumbents: characters active in the quiet window, most recent first,
  // limited to the slots (a tier that just tightened drops the oldest)
  const windowStart = now - cfg.quietWindowSec * 1000;
  const recent = [...roomPosts]
    .filter((p) => p.at >= windowStart)
    .sort((a, b) => b.at - a.at);
  const incumbents: string[] = [];
  for (const p of recent) {
    if (!incumbents.includes(p.userId)) incumbents.push(p.userId);
  }
  const keep = new Set(incumbents.slice(0, slots));

  const ready = lineup.filter(
    (m) => m.active && characterReadyAt(m.userId, m.lastPostedAt, cfg) <= now,
  );
  // incumbents first, then whoever has waited longest
  ready.sort((a, b) => {
    const ka = keep.has(a.userId) ? 0 : 1;
    const kb = keep.has(b.userId) ? 0 : 1;
    if (ka !== kb) return ka - kb;
    return (a.lastPostedAt ?? 0) - (b.lastPostedAt ?? 0);
  });

  const mode: Speaker["mode"] = tier === "one" ? "listener_reply_only" : "any";
  const speakers: Speaker[] = [];
  const activeSet = new Set(keep);
  for (const m of ready) {
    if (keep.has(m.userId)) {
      speakers.push({ userId: m.userId, mode });
    } else if (activeSet.size < slots) {
      activeSet.add(m.userId);
      speakers.push({ userId: m.userId, mode });
    }
  }
  return { tier, speakers, budget };
}

/**
 * Send times for `count` messages inside this tick's window (27.7): each at
 * least 8s after the room's last character post and after each other, at
 * uneven offsets so no rhythm shows. Returns fewer times if the window can't
 * hold them; never bunches messages up to fit.
 */
export function planSendTimes(
  count: number,
  now: number,
  lastRoomPostAt: number | null,
  rand: () => number = Math.random,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number[] {
  const spacing = cfg.minSpacingSec * 1000;
  const end = now + cfg.tickWindowSec * 1000;
  let earliest = Math.max(now, (lastRoomPostAt ?? -Infinity) + spacing);
  if (earliest > end) return [];
  // plan only as many as the window can hold at minimum spacing; the rest
  // wait for a later tick (never bunched, never all dropped for one too many)
  const n = Math.min(count, Math.floor((end - earliest) / spacing) + 1);
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    if (earliest > end) break;
    const remainingSlots = n - i;
    // leave room for the rest at minimum spacing
    const latest = end - (remainingSlots - 1) * spacing;
    if (latest < earliest) break;
    const t = Math.round(earliest + rand() * Math.min(latest - earliest, spacing * 2));
    times.push(t);
    earliest = t + spacing;
  }
  return times;
}

// ------------------------------------------------------------ replies

export type ThreadMessage = {
  id: string;
  authorId: string;
  isCharacter: boolean;
  depth: number;
};

/**
 * 27.6/27.7: may this character reply to `parent`?
 * `ancestors` = the parent's ancestors, nearest first, up to the root.
 * - character to character: the reply's depth stays within 2 and the run of
 *   consecutive character messages (a real listener resets it) stays within 3;
 *   never to itself;
 * - to a real listener: only when that listener replied to THIS character,
 *   and only once per thread. Never under a real listener's own message
 *   otherwise, so a character never starts a thread under a real top-level.
 */
export function canCharacterReply(
  input: {
    characterId: string;
    parent: ThreadMessage;
    ancestors: ThreadMessage[];
    /** has this character already replied to a real listener in this root thread? */
    alreadyRepliedToListenerInThread: boolean;
  },
  cfg: CharacterConfig = CHARACTER_CONFIG,
): { ok: true } | { ok: false; reason: string } {
  const { characterId, parent, ancestors } = input;

  if (parent.isCharacter) {
    if (parent.authorId === characterId) return { ok: false, reason: "self" };
    if (parent.depth + 1 > cfg.maxThreadDepth) return { ok: false, reason: "depth" };
    let run = 0;
    for (const m of [parent, ...ancestors]) {
      if (!m.isCharacter) break;
      run++;
    }
    if (run + 1 > cfg.maxCharacterRun) return { ok: false, reason: "run" };
    return { ok: true };
  }

  // parent is a real listener
  const grandparent = ancestors[0];
  if (!grandparent || grandparent.authorId !== characterId) {
    return { ok: false, reason: "not_a_reply_to_this_character" };
  }
  if (input.alreadyRepliedToListenerInThread) {
    return { ok: false, reason: "once_per_thread" };
  }
  return { ok: true };
}

// ------------------------------------------------------------ host questions

/** 27.6: at most one character question to the host per room per 10 min. */
export function hostQuestionAllowed(
  lastCharacterQuestionAt: number | null,
  now: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): boolean {
  return (
    lastCharacterQuestionAt == null ||
    now - lastCharacterQuestionAt >= cfg.hostQuestionEverySec * 1000
  );
}

// ------------------------------------------------------------ spoiler hold

/** 27.8: a message reacting to a goal/card/penalty/VAR event may not appear
 *  sooner than 60s after the event first showed in the room's stats. Returns
 *  when it may be released (now if the hold has passed). */
export function spoilerReleaseAt(
  eventFirstSeenAt: number,
  now: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number {
  return Math.max(now, eventFirstSeenAt + cfg.spoilerHoldSec * 1000);
}

/** 27.8: a mood snapshot taken while any such event is inside its hold gives
 *  the event away, so it is held too. Returns the hold end, or null. */
export function moodHeldUntil(
  eventFirstSeenTimes: number[],
  takenAt: number,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): number | null {
  const hold = cfg.spoilerHoldSec * 1000;
  const open = eventFirstSeenTimes
    .filter((t) => t <= takenAt && t + hold > takenAt)
    .map((t) => t + hold);
  return open.length > 0 ? Math.max(...open) : null;
}
