import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanPostText, searchBluesky } from "@/lib/bluesky";
import {
  buildMatchView,
  callCharacterModel,
  validateDrafts,
  type BrainSpeaker,
  type ChatLine,
  type Draft,
} from "@/lib/characterBrain";
import { CHARACTER_CONFIG, charactersGloballyEnabled } from "@/lib/characterConfig";
import { characterRoomEligibility, type CharacterRoomFacts } from "@/lib/characterEligibility";
import {
  canCharacterReply,
  dueSpeakers,
  hostQuestionAllowed,
  planSendTimes,
  type LineupMember,
  type RoomPost,
  type ThreadMessage,
} from "@/lib/characterPacing";
import { checkCharacterMessage, collectAllowedNumbers } from "@/lib/characterRules";
import { ensureRoomLineup, loadCharacterRoomFacts } from "@/lib/characters";
import { insertAndPublishChatMessage, insertAndPublishQuestion } from "@/lib/roomWrites";
import { getFixtureStats, type FixtureStats } from "@/lib/stats";

/**
 * One character tick for a set of rooms (FR-27.10). Per room: claim the room,
 * decide who is due (pacing), read Bluesky if the last read is over 60s old,
 * make ONE model call, check every line against the rules, then send at
 * uneven, spaced moments inside this tick's window. Dry run does everything
 * except write: no claim, no line-up, no mood row, no messages, no logs.
 */

type RoomFacts = CharacterRoomFacts & { id: string };

export type RoomTickReport = {
  roomId: string;
  skipped?: string;
  tier?: string;
  due?: string[];
  budget?: number;
  holdOpen?: boolean;
  blueskyPosts?: number;
  blueskyError?: string;
  moodTopics?: { topic: string; split: string }[];
  drafts?: { username: string; kind: string; reply: boolean; body: string; sendInSec?: number }[];
  rejected?: { username: string; kind: string; reason: string }[];
  sent?: number;
  usage?: { input: number; output: number; costUsd: number };
  ms: number;
};

const CHAT_FETCH = 40;
const HISTORY_PER_CHARACTER = 8;
const MAX_SPEAKERS_IN_PROMPT = 6;
const MAX_POSTS = 60;
const CLAIM_STALE_MS = 90_000;
/** sends finish this long before the next tick starts */
const SEND_MARGIN_MS = 3_000;

/** The outside world, swappable so the tests can end the broadcast in the
 *  middle of a tick (scripts/characters-test.ts). */
export type TickDeps = {
  search: typeof searchBluesky;
  model: typeof callCharacterModel;
  stats: typeof getFixtureStats;
  sleep: (ms: number) => Promise<unknown>;
};
const LIVE_DEPS: TickDeps = {
  search: searchBluesky,
  model: callCharacterModel,
  stats: getFixtureStats,
  sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms))),
};

async function logEvent(
  service: SupabaseClient,
  event: "character_message_posted" | "character_message_dropped" | "character_message_held",
  roomId: string,
  props: Record<string, unknown>,
): Promise<void> {
  // user_id stays null: operational metrics only, never a person (27.3)
  await service.from("events").insert({ event, room_id: roomId, user_id: null, props });
}

/** 27.10 claim: one tick per room at a time; a crashed tick frees it after 90s */
async function claimRoom(service: SupabaseClient, roomId: string, now: number): Promise<boolean> {
  await service
    .from("character_room_state")
    .upsert({ room_id: roomId }, { onConflict: "room_id", ignoreDuplicates: true });
  const stale = new Date(now - CLAIM_STALE_MS).toISOString();
  const { data } = await service
    .from("character_room_state")
    .update({ tick_claimed_at: new Date(now).toISOString() })
    .eq("room_id", roomId)
    .or(`tick_claimed_at.is.null,tick_claimed_at.lt.${stale}`)
    .select("room_id");
  return (data ?? []).length > 0;
}

async function releaseRoom(service: SupabaseClient, roomId: string): Promise<void> {
  await service.from("character_room_state").update({ tick_claimed_at: null }).eq("room_id", roomId);
}

/** Dry run must not change the rotation: read the line-up, or preview it. */
async function previewLineup(service: SupabaseClient, roomId: string): Promise<string[]> {
  const { data } = await service.from("room_character_lineup").select("user_id").eq("room_id", roomId);
  if (data && data.length > 0) return data.map((r) => r.user_id as string);
  const { data: next } = await service
    .from("characters")
    .select("user_id")
    .eq("active", true)
    .order("last_lineup_at", { ascending: true, nullsFirst: true })
    .limit(CHARACTER_CONFIG.maxCharactersPerMatch);
  return (next ?? []).map((r) => r.user_id as string);
}

/** 27.14: each speaker's own newest messages, this match and earlier ones,
 *  oldest first. One query: the limit applies per profile, not to the total. */
export async function loadHistories(
  service: SupabaseClient,
  userIds: string[],
): Promise<Map<string, string[]>> {
  const { data } = await service
    .from("profiles")
    .select("user_id, messages:chat_messages!chat_messages_user_id_fkey(body, created_at)")
    .in("user_id", userIds)
    .is("messages.deleted_at", null)
    .is("messages.hidden_by", null)
    .order("created_at", { referencedTable: "messages", ascending: false })
    .limit(HISTORY_PER_CHARACTER, { referencedTable: "messages" })
    .returns<{ user_id: string; messages: { body: string }[] }[]>();
  return new Map((data ?? []).map((p) => [p.user_id, p.messages.map((m) => m.body).reverse()]));
}

type ChatRow = {
  id: string;
  user_id: string;
  body: string;
  parent_id: string | null;
  root_id: string;
  depth: number;
  created_at: string;
  author: { username: string; is_character: boolean } | null;
};

export async function runCharacterTick(
  service: SupabaseClient,
  rooms: RoomFacts[],
  opts: { dryRun?: boolean; deps?: TickDeps } = {},
): Promise<RoomTickReport[]> {
  const deps = opts.deps ?? LIVE_DEPS;
  return Promise.all(rooms.map((r) => runRoom(service, r, !!opts.dryRun, deps)));
}

async function runRoom(
  service: SupabaseClient,
  room: RoomFacts,
  dryRun: boolean,
  deps: TickDeps,
): Promise<RoomTickReport> {
  const started = Date.now();
  const report: RoomTickReport = { roomId: room.id, ms: 0 };
  const done = () => ({ ...report, ms: Date.now() - started });

  if (!dryRun && !(await claimRoom(service, room.id, started))) {
    report.skipped = "busy";
    return done();
  }
  try {
    await tickRoom(service, room, dryRun, started, report, deps);
  } catch (err) {
    report.skipped = `error: ${(err as Error).message}`;
  } finally {
    if (!dryRun) await releaseRoom(service, room.id);
  }
  return done();
}

async function tickRoom(
  service: SupabaseClient,
  room: RoomFacts,
  dryRun: boolean,
  started: number,
  report: RoomTickReport,
  deps: TickDeps,
): Promise<void> {
  const now = started;
  const cfg = CHARACTER_CONFIG;

  // The host can end the broadcast (or flip a switch) while this tick runs, so
  // the room is read again before every Bluesky search, before the model call,
  // before anything is stored and before each message. A dry run previews
  // rooms that are not live, so it skips this.
  const stopped = async (): Promise<boolean> => {
    if (dryRun) return false;
    const facts = await loadCharacterRoomFacts(service, room.id);
    if (facts && characterRoomEligibility(facts, charactersGloballyEnabled()).ok) return false;
    report.skipped = "stopped";
    return true;
  };

  // ---- line-up and its characters
  const lineupIds = dryRun ? await previewLineup(service, room.id) : await ensureRoomLineup(service, room.id);
  if (lineupIds.length === 0) {
    report.skipped = "no_lineup";
    return;
  }
  const { data: chars } = await service
    .from("characters")
    .select("user_id, active, last_posted_at, profile:profiles!characters_user_id_fkey(username)")
    .in("user_id", lineupIds);
  const usernameOf = new Map<string, string>();
  const lineup: LineupMember[] = (chars ?? []).map((c) => {
    usernameOf.set(c.user_id as string, (c.profile as unknown as { username: string }).username);
    return {
      userId: c.user_id as string,
      active: c.active as boolean,
      lastPostedAt: c.last_posted_at ? Date.parse(c.last_posted_at as string) : null,
    };
  });

  // ---- recent chat (newest CHAT_FETCH, shown oldest first)
  const { data: chatDesc } = await service
    .from("chat_messages")
    .select("id, user_id, body, parent_id, root_id, depth, created_at, author:profiles!chat_messages_user_id_fkey(username, is_character)")
    .eq("room_id", room.id)
    .is("hidden_by", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(CHAT_FETCH)
    .returns<ChatRow[]>();
  const chat = [...(chatDesc ?? [])].reverse();
  const windowStart = now - cfg.quietWindowSec * 1000;
  const realInWindow = chat.filter(
    (m) => !m.author?.is_character && Date.parse(m.created_at) >= windowStart,
  ).length;

  // ---- this room's recent character posts (character_log covers questions too)
  const { data: logRows } = await service
    .from("character_log")
    .select("user_id, kind, created_at")
    .eq("room_id", room.id)
    .gte("created_at", new Date(Math.min(windowStart, now - cfg.hostQuestionEverySec * 1000)).toISOString())
    .order("created_at", { ascending: true });
  const roomPosts: RoomPost[] = (logRows ?? [])
    .filter((r) => Date.parse(r.created_at as string) >= windowStart)
    .map((r) => ({ userId: r.user_id as string, at: Date.parse(r.created_at as string) }));
  const lastHostQ = (logRows ?? []).filter((r) => r.kind === "host_question").pop();
  const hostQOk = hostQuestionAllowed(lastHostQ ? Date.parse(lastHostQ.created_at as string) : null, now);

  // ---- who is due (27.7)
  const decision = dueSpeakers({ now, lineup, roomPosts, realMessagesInWindow: realInWindow });
  report.tier = decision.tier;
  report.budget = decision.budget;
  report.due = decision.speakers.map((s) => usernameOf.get(s.userId) ?? s.userId);
  if (decision.speakers.length === 0 || decision.budget === 0) {
    report.skipped = "no_one_due";
    return;
  }

  // ---- reply targets per speaker (27.6/27.7)
  const refOf = new Map<string, string>(); // message id -> ref
  const refs = new Map<string, string>(); // ref -> message id
  chat.forEach((m, i) => {
    refOf.set(m.id, `m${i + 1}`);
    refs.set(`m${i + 1}`, m.id);
  });
  const byId = new Map(chat.map((m) => [m.id, m]));
  const asThread = (m: ChatRow): ThreadMessage => ({
    id: m.id,
    authorId: m.user_id,
    isCharacter: !!m.author?.is_character,
    depth: m.depth,
  });
  const ancestorsOf = (m: ChatRow): ThreadMessage[] => {
    const out: ThreadMessage[] = [];
    let p = m.parent_id ? byId.get(m.parent_id) : undefined;
    while (p) {
      out.push(asThread(p));
      p = p.parent_id ? byId.get(p.parent_id) : undefined;
    }
    return out;
  };

  const chosen = decision.speakers.slice(0, Math.min(MAX_SPEAKERS_IN_PROMPT, decision.budget * 2));
  const speakers: BrainSpeaker[] = [];
  for (const s of chosen) {
    const username = usernameOf.get(s.userId);
    if (!username) continue;
    const mine = chat.filter((m) => m.user_id === s.userId);
    const repliedTo = new Set(mine.map((m) => m.parent_id).filter(Boolean));
    const replyRefs: string[] = [];
    for (const parent of chat) {
      if (repliedTo.has(parent.id)) continue;
      const repliedToListenerInThread = mine.some((m) => {
        const p = m.parent_id ? byId.get(m.parent_id) : undefined;
        return m.root_id === parent.root_id && !!p && !p.author?.is_character;
      });
      const ok = canCharacterReply({
        characterId: s.userId,
        parent: asThread(parent),
        ancestors: ancestorsOf(parent),
        alreadyRepliedToListenerInThread: repliedToListenerInThread,
      });
      if (!ok.ok) continue;
      if (s.mode === "listener_reply_only" && parent.author?.is_character) continue;
      replyRefs.push(refOf.get(parent.id)!);
    }
    if (s.mode === "listener_reply_only" && replyRefs.length === 0) continue;
    speakers.push({ userId: s.userId, username, mode: s.mode, replyRefs, history: [] });
  }
  if (speakers.length === 0) {
    report.skipped = "nothing_to_reply_to";
    return;
  }
  const histories = await loadHistories(service, speakers.map((s) => s.userId));
  for (const s of speakers) s.history = histories.get(s.userId) ?? [];

  // ---- match data and the spoiler hold (27.8)
  const { data: fixture } = await service
    .from("rooms")
    .select("fixture:fixtures!rooms_fixture_id_fkey(home_team, away_team, kickoff_utc, sportmonks_fixture_id)")
    .eq("id", room.id)
    .maybeSingle<{ fixture: { home_team: string; away_team: string; kickoff_utc: string; sportmonks_fixture_id: number | null } | null }>();
  const fx = fixture?.fixture;
  let stats: FixtureStats | null = null;
  if (fx?.sportmonks_fixture_id) {
    stats = await deps.stats(fx.sportmonks_fixture_id).catch(() => null);
  }
  const { data: state } = await service
    .from("character_room_state")
    .select("seen_events")
    .eq("room_id", room.id)
    .maybeSingle<{ seen_events: Record<string, number> }>();
  const mv = buildMatchView({
    home: fx?.home_team ?? "Home",
    away: fx?.away_team ?? "Away",
    roomState: room.state,
    stats,
    // a dry run of a room no tick has seen previews the steady state: events
    // already in the stats count as long seen, so nothing is held
    seenEvents:
      state?.seen_events ??
      (dryRun ? Object.fromEntries((stats?.events ?? []).map((e) => [e.id, 0])) : {}),
    now,
    holdMs: cfg.spoilerHoldSec * 1000,
  });
  report.holdOpen = mv.holdOpen;
  if (!dryRun) {
    await service.from("character_room_state").update({ seen_events: mv.seenEvents }).eq("room_id", room.id);
    if (mv.holdOpen) {
      await logEvent(service, "character_message_held", room.id, {
        reason: "spoiler_hold",
        releaseAt: new Date(mv.releaseAt!).toISOString(),
      });
    }
  }

  // ---- mood: latest snapshot, plus a fresh Bluesky read when due (27.5).
  // No read while a hold is open: posts would give the event away.
  const { data: lastMood } = await service
    .from("room_mood")
    .select("id, taken_at, volume, topics")
    .eq("room_id", room.id)
    .order("taken_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string; taken_at: string; volume: number; topics: { topic: string; split: string }[] }>();
  let posts: string[] = [];
  const readDue = !lastMood || now - Date.parse(lastMood.taken_at) >= cfg.blueskyReadEverySec * 1000;
  if (readDue && !mv.holdOpen) {
    try {
      const since = new Date(lastMood ? Date.parse(lastMood.taken_at) : now - 10 * 60_000).toISOString();
      // bare "Arsenal" also finds weapons and politics, so pair it with the
      // opponent (Bluesky search ANDs the words), plus fan-only terms
      const opponent = [fx?.home_team, fx?.away_team]
        .filter((t): t is string => !!t && !/^arsenal$/i.test(t))
        .map((t) => t.replace(/\b(hotspur|fc|afc)\b/gi, "").trim())[0];
      const terms = new Set([opponent ? `Arsenal ${opponent}` : "Arsenal football", "Gunners", "COYG"]);
      const seen = new Set<string>();
      for (const q of terms) {
        if (await stopped()) return;
        for (const p of await deps.search(service, q, since)) {
          const text = cleanPostText(p.text);
          if (text.length >= 15 && !seen.has(text)) {
            seen.add(text);
            posts.push(text);
          }
        }
      }
      posts = posts.slice(0, MAX_POSTS);
    } catch (err) {
      report.blueskyError = (err as Error).message;
    }
  }
  report.blueskyPosts = posts.length;

  // ---- the one model call
  const chatLines: ChatLine[] = chat.map((m) => ({
    ref: refOf.get(m.id)!,
    author: m.author?.username ?? "someone",
    isCharacter: !!m.author?.is_character,
    replyTo: m.parent_id ? refOf.get(m.parent_id) ?? null : null,
    body: m.body,
  }));
  const moodTopics = posts.length > 0 ? [] : (lastMood?.topics ?? []);
  if (await stopped()) return;
  const { output, usage } = await deps.model({
    match: mv.view,
    kickoff: fx?.kickoff_utc ?? null,
    moodTopics,
    posts,
    chat: chatLines,
    speakers,
    budget: decision.budget,
    hostQuestionAllowed: hostQOk,
  });
  report.usage = usage;
  if (await stopped()) return;

  // ---- store the new mood (topics only, never post text)
  let moodId: string | null = lastMood?.id ?? null;
  const freshTopics = posts.length > 0 ? output.mood_topics.slice(0, 4) : [];
  report.moodTopics = freshTopics;
  if (!dryRun && posts.length > 0) {
    const { data: mood } = await service
      .from("room_mood")
      .insert({ room_id: room.id, volume: posts.length, topics: freshTopics })
      .select("id")
      .single<{ id: string }>();
    moodId = mood?.id ?? moodId;
  }

  // ---- validate, then the rules check (27.9: drop, never rewrite)
  const hasMood = freshTopics.length > 0 || moodTopics.length > 0;
  const { accepted, rejected } = validateDrafts(output.messages, {
    speakers,
    refs,
    budget: decision.budget,
    hostQuestionAllowed: hostQOk,
    hasMood,
  });
  report.rejected = [...rejected];
  const allowedNumbers = collectAllowedNumbers(mv.view, { volume: posts.length || lastMood?.volume || 0 });
  const listenerLines = chat.filter((m) => !m.author?.is_character).map((m) => m.body);
  const passed: Draft[] = [];
  for (const d of accepted) {
    const r = checkCharacterMessage(d.body, { allowedNumbers, sourceTexts: [...posts, ...listenerLines] });
    if (r.ok) {
      passed.push(d);
    } else {
      report.rejected.push({ username: d.username, kind: d.kind, reason: r.reason });
      if (!dryRun) {
        await logEvent(service, "character_message_dropped", room.id, {
          characterId: d.userId,
          kind: d.kind,
          reason: r.reason,
        });
      }
    }
  }
  for (const r of rejected) {
    if (!dryRun) await logEvent(service, "character_message_dropped", room.id, { username: r.username, kind: r.kind, reason: r.reason });
  }

  // ---- when to send: spaced 8s+, unevenly, inside what is left of the window
  const sendFrom = Date.now();
  const windowLeftSec = Math.max(0, (started + cfg.tickWindowSec * 1000 - SEND_MARGIN_MS - sendFrom) / 1000);
  const lastRoomPostAt = roomPosts.length > 0 ? Math.max(...roomPosts.map((p) => p.at)) : null;
  const times = planSendTimes(passed.length, sendFrom, lastRoomPostAt, Math.random, {
    ...cfg,
    tickWindowSec: windowLeftSec,
  });
  const toSend = passed.slice(0, times.length);
  report.drafts = passed.map((d, i) => ({
    username: d.username,
    kind: d.kind,
    reply: d.parentId != null,
    body: d.body,
    sendInSec: times[i] != null ? Math.round((times[i] - sendFrom) / 1000) : undefined,
  }));
  if (dryRun) return;

  // ---- send (27.11), re-checking the switches before each message
  let sent = 0;
  for (let i = 0; i < toSend.length; i++) {
    await deps.sleep(times[i] - Date.now());
    const d = toSend[i];
    // both checks are read fresh for every message, at the same time
    const [facts, { data: ch }] = await Promise.all([
      loadCharacterRoomFacts(service, room.id),
      service
        .from("characters")
        .select("active")
        .eq("user_id", d.userId)
        .maybeSingle<{ active: boolean }>(),
    ]);
    if (!facts || !characterRoomEligibility(facts, charactersGloballyEnabled()).ok) {
      report.skipped = "stopped";
      break;
    }
    if (!ch?.active) continue;

    let messageId: string | null = null;
    let questionId: string | null = null;
    if (d.kind === "host_question") {
      const w = await insertAndPublishQuestion(service, { roomId: room.id, userId: d.userId, body: d.body });
      if (!w.ok) continue;
      questionId = w.row.id;
    } else {
      const w = await insertAndPublishChatMessage(service, {
        roomId: room.id,
        userId: d.userId,
        body: d.body,
        parentId: d.parentId,
        isWaitingRoom: facts.state === "waiting",
      });
      if (!w.ok) continue;
      messageId = w.row.id;
    }
    await service.from("character_log").insert({
      room_id: room.id,
      user_id: d.userId,
      message_id: messageId,
      question_id: questionId,
      kind: d.kind,
      mood_id: moodId,
    });
    await service.from("characters").update({ last_posted_at: new Date().toISOString() }).eq("user_id", d.userId);
    await logEvent(service, "character_message_posted", room.id, { characterId: d.userId, kind: d.kind });
    sent++;
  }
  report.sent = sent;
}
