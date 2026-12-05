import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { callerFlagSummary } from "@/lib/callers";
import {
  createServiceClient,
  createSupabaseServerClient,
  getCurrentUserAndProfile,
} from "@/lib/db/server";
import type { Link, Question, TalkRequest } from "@/lib/db/types";
import { predictionAggregate } from "@/lib/predictions";
import { loadActivePoll } from "@/lib/polls";
import { ratingsAggregate } from "@/lib/ratings";
import { recordingPauseState } from "@/lib/recordingPause";
import { loadRoomThreadMessages } from "@/lib/db/threads";
import { isAdmin } from "@/lib/roles";
import { isRoomHost } from "@/lib/roomHosts";
import type { StatOverrides } from "@/lib/statOverrides";

/**
 * Read-only reconcilable snapshot of a room (M-4, audit). After an Ably
 * reconnect, clients fetch this to rebuild the state the realtime layer may
 * have missed (golden rule 5: reconstruct from the DB). Mirrors the
 * server-side slice the room page computes; never writes or publishes.
 * Moderator-only fields (questions, pending talk requests) are returned only
 * to the room commentator / admin.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid room." }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const { data: room } = await supabase
    .from("rooms")
    .select(
      "state, broadcast_start, chat_open, links_open, characters_on, hls_url, commentator_id",
    )
    .eq("id", id)
    .maybeSingle<{
      state: string;
      broadcast_start: string | null;
      chat_open: boolean;
      links_open: boolean;
      characters_on: boolean;
      hls_url: string | null;
      commentator_id: string;
    }>();
  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }

  const service = createServiceClient();
  const [
    recordingPause,
    { data: clockEvents },
    { data: sliderRows },
    { data: predRows },
    { data: ratingRows },
    messages,
    { data: links },
  ] = await Promise.all([
    recordingPauseState(service, id),
    supabase
      .from("clock_events")
      .select("action, server_ts, offset_seconds")
      .eq("room_id", id)
      .order("server_ts", { ascending: true }),
    service.from("slider_votes").select("value").eq("room_id", id),
    service.from("predictions").select("home_score, away_score").eq("room_id", id),
    service.from("player_ratings").select("player_id, rating").eq("room_id", id),
    // chat as COMPLETE threads via the RLS client so hidden rows stay redacted
    // for non-mods (0011/0017) and a reconnect never rebuilds a half thread (M-4).
    loadRoomThreadMessages(supabase, id),
    supabase
      .from("links")
      .select("*, author:profiles!links_user_id_fkey(username, role, avatar_url)")
      .eq("room_id", id)
      .order("created_at", { ascending: false })
      .limit(50)
      .returns<Link[]>(),
  ]);
  const sliderCount = sliderRows?.length ?? 0;
  const sliderAgg = {
    avg:
      sliderCount === 0
        ? 50
        : Math.round(sliderRows!.reduce((s, v) => s + v.value, 0) / sliderCount),
    count: sliderCount,
  };
  const predictionAgg = predictionAggregate(predRows ?? []);
  const ratingsAgg = ratingsAggregate(ratingRows ?? []);
  const activePoll = await loadActivePoll(service, id);

  // commentator's Info/Line-up corrections (golden rule 5: recover on reconnect)
  const { data: ovRow } = await supabase
    .from("room_stat_overrides")
    .select("overrides")
    .eq("room_id", id)
    .maybeSingle<{ overrides: StatOverrides }>();

  const { user, profile } = await getCurrentUserAndProfile();
  const isModerator =
    !!user &&
    ((await isRoomHost(service, user.id, id)) || isAdmin(user.id, profile));

  // questions are PUBLIC now (founder 2026-09-22): everyone recovers the
  // non-dismissed list; only pending talk requests stay moderator-only
  const [{ data: qs }, { data: bulletinRow }] = await Promise.all([
    service
      .from("questions")
      .select("*, author:profiles!questions_user_id_fkey(username, role, avatar_url, is_character)")
      .eq("room_id", id)
      .neq("status", "dismissed")
      .order("created_at", { ascending: false })
      .limit(100)
      .returns<Question[]>(),
    service
      .from("room_bulletins")
      .select("id, body, created_at")
      .eq("room_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ id: string; body: string; created_at: string }>(),
  ]);
  const questions: Question[] = qs ?? [];

  let talkRequests: TalkRequest[] = [];
  if (isModerator) {
    const { data: trs } = await service
      .from("talk_requests")
      .select("*, author:profiles!talk_requests_user_id_fkey(username, role, avatar_url)")
      .eq("room_id", id)
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .returns<TalkRequest[]>();
    talkRequests = await Promise.all(
      (trs ?? []).map(async (tr) => ({
        ...tr,
        caller_flags: await callerFlagSummary(service, tr.user_id),
      })),
    );
  }

  return NextResponse.json({
    state: room.state,
    sliderAgg,
    predictionAgg,
    activePoll,
    ratingsAgg,
    broadcastStart: room.broadcast_start,
    chatOpen: room.chat_open,
    linksOpen: room.links_open,
    // FR-27.4 host switch, reconstructable after reconnect
    charactersOn: room.characters_on,
    hlsUrl: room.hls_url,
    // recording pause (founder 2026-08-22): reconstructable after reconnect
    recordingPausedSince: recordingPause.paused ? recordingPause.since : null,
    clockEvents: clockEvents ?? [],
    messages: messages ?? [],
    links: links ?? [],
    questions,
    talkRequests,
    statOverrides: ovRow?.overrides ?? null,
    // latest team-news bulletin (founder 2026-09-22): the card everyone's
    // stats rail shows, recovered like recording/stat_overrides
    bulletin: bulletinRow
      ? {
          id: bulletinRow.id,
          body: bulletinRow.body,
          createdAt: bulletinRow.created_at,
        }
      : null,
  });
}
