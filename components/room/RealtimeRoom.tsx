"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFixtureStats } from "@/lib/hooks/useFixtureStats";
import { useMatchHistory } from "@/lib/hooks/useMatchHistory";
import { useFotmobLinks } from "@/lib/hooks/useFotmobLinks";
import { useDelayed } from "@/lib/hooks/useDelayed";
import { clockEventsUntil, matchDataDelay, stateAfterEvents } from "@/lib/syncDelay";
import { applyStatOverrides, type StatOverrides } from "@/lib/statOverrides";
import type { StatTab } from "@/lib/stats";
import * as Ably from "ably";
import type {
  Bulletin,
  ChatMessage,
  Link,
  MyPollVote,
  MyPrediction,
  MyRatings,
  PollState,
  PredictionAggregate,
  Question,
  RatingPlayer,
  RatingsAggregate,
  RoomKind,
  RoomState,
  SliderAggregate,
  TalkRequest,
} from "@/lib/db/types";
import { MatchHeader } from "@/components/MatchHeader";
import { StatsPanel } from "@/components/StatsPanel";
import { BugReporter } from "@/components/room/BugReporter";
import { RoomMasthead, Scoreboard } from "./RoomHeader";
import {
  BulletinCard,
  FormLastFive,
  HeadToHead,
  MatchStatsBlocks,
  MiniTable,
  MomentumStrip,
} from "./rail/StatsRailModules";
import { GameInfoPanel, ProductionDesk } from "./InfoRailPanels";
import { AskGantryPanel } from "./AskGantryPanel";
import { PitchLineup } from "@/components/stats/PitchLineup";
import { PredictedLineupsNote } from "@/components/stats/PredictedLineupsNote";
import { lineupDiscColors } from "@/lib/teamColors";
import { track } from "@/lib/track";
import {
  deriveClock,
  formatClock,
  type ClockEventInput,
} from "@/lib/clock";
import {
  HostAudioAlerts,
  ListenerBar,
  MicControls,
  SpeakerChips,
} from "./audio/LiveAudioControls";
import { SyncSheet } from "./audio/SyncSheet";
import { useRoomAudio } from "./audio/useRoomAudio";
import { ClockControls } from "./ClockControls";
import { RecordingControls } from "./RecordingControls";
import { CommentatorBar } from "./CommentatorBar";
import { Countdown } from "./Countdown";
import { DownloadsPanel } from "./DownloadsPanel";
import { InteractionButtons } from "./InteractionButtons";
import { AggregateMeter, PreferenceSlider } from "./PreferenceSlider";
import { ScorePredictor } from "./ScorePredictor";
import { PollComposer, PollWidget } from "./PollWidget";
import { RosterPanel } from "./RosterPanel";
import { PlayerRatings } from "./PlayerRatings";
import { MatchFactsPanel } from "./MatchFactsPanel";
import { FollowButton } from "@/components/FollowButton";
import { useToast } from "@/components/Toast";
import { ThemeToggle } from "@/components/ThemeToggle";
import { UserMenu } from "@/components/UserMenu";
import { Avatar } from "@/components/Avatar";
import { ProfilePopover } from "@/components/ProfilePopover";
import { ShareButton } from "@/components/room/ShareButton";
import { HowThisWorks } from "./HowThisWorks";
import {
  claimOnAir,
  refreshOnAirClaim,
  releaseOnAirClaim,
} from "@/lib/onAirClaim";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

/**
 * Live room: chat + links + lifecycle over Ably, DB as source of truth.
 * Control-channel `state` events drive lock/unlock on every client with
 * no reload (FR-3.3); the commentator's private channel carries questions
 * and talk requests. Clients are subscribe-only; writes go to API routes.
 */

export type Viewer = {
  userId: string;
  username: string;
  avatarUrl: string | null;
  role: "listener" | "commentator" | "admin";
  isModerator: boolean; // room commentator or admin
  isRoomCommentator: boolean;
} | null;

export type RoomInfo = {
  id: string;
  state: RoomState;
  scheduledKickoff: string;
  /** 'match' or 'discussion' (anytime rooms, migration 0038) */
  kind: RoomKind;
  /** display name: a discussion room's own title, else "Home vs Away" */
  title: string;
  home: string;
  away: string;
  homeScore: number;
  awayScore: number;
  commentatorUsername: string;
  /** all accepted hosts, creator first (FR-25.4 both-badge display) */
  hosts: { username: string; avatarUrl: string | null }[];
  /** accepted host user ids — lets the bar tell a co-host from a caller */
  hostIds: string[];
  commentatorId: string;
  competition: string; // league/competition name for the match-bar chip
  fixtureId: number; // the room's fixture id (PK; negative for dev seeds, epoch-ms for admin games)
  comingSoon: boolean; // admin game with no Sportmonks data yet → "Information coming soon"
  /** public read-only demo room: chat disabled, no sign-in wall / waiting
   *  banner, polls open to guests (config.DEMO_ROOM_SLUGS) */
  demo: boolean;
};

// recording exists only between Start and End Broadcast (mirrors /api/recording-pause)
const RECORDING_STATES: ReadonlySet<RoomState> = new Set<RoomState>([
  "pregame",
  "live_1h",
  "halftime",
  "live_2h",
  "extra_time",
  "postgame",
]);

type Props = {
  room: RoomInfo;
  viewer: Viewer;
  viewerFollowsCommentator: boolean;
  initialMessages: ChatMessage[];
  initialLinks: Link[];
  myMessageVotes: Record<string, 1 | -1>;
  myLinkVotes: Record<string, 1 | -1>;
  initialQuestions: Question[];
  /** the viewer's own question upvotes (Ask the Gantry is public, 0054) */
  myQuestionVotes: Record<string, 1>;
  /** latest host-pushed team-news bulletin, null when none yet */
  initialBulletin: Bulletin | null;
  initialTalkRequests: TalkRequest[];
  sliderAgg: SliderAggregate;
  mySliderValue: number | null;
  predictionAgg: PredictionAggregate;
  myPrediction: MyPrediction;
  activePoll: PollState;
  myPollVote: MyPollVote;
  ratingsAgg: RatingsAggregate;
  myRatings: MyRatings;
  talkConsentGiven: boolean;
  hasPendingTalk: boolean;
  initialStatOverrides: StatOverrides | null;
  initialBroadcastStart: string | null;
  initialChatOpen: boolean;
  initialLinksOpen: boolean;
  /** FR-27.4: room characters can run here (desk shows the switch) */
  charactersAvailable: boolean;
  /** FR-27.4: rooms.characters_on */
  initialCharactersOn: boolean;
  initialHlsUrl: string | null;
  /** ISO time the recording was paused at, null when recording normally */
  initialRecordingPausedSince: string | null;
  initialClockEvents: ClockEventInput[];
};

type ConnState = "connecting" | "connected" | "broken";

/** Close a listener-metrics segment (FR-9.4). sendBeacon survives tab-close /
 *  refresh, where a normal fetch would be cancelled; falls back to keepalive. */
function stopListenSegment(id: string) {
  const body = JSON.stringify({ action: "stop", id });
  try {
    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon("/api/listen", new Blob([body], { type: "application/json" }));
      return;
    }
  } catch {
    /* fall through to fetch */
  }
  void fetch("/api/listen", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

const INPUTS_OPEN: RoomState[] = [
  "pregame",
  "live_1h",
  "halftime",
  "live_2h",
  "extra_time",
  "postgame",
];

/* Floating-emoji reactions were removed from the UI on 2026-08-05 and the
 * removal is intentional, so the transport went with them: no sender, no
 * subscriber, and no Ably channel attach per listener for something that
 * nothing renders. The route + channel capability are retired alongside. */

/** A match event rendered INTO the chat stream (founder 2026-09-22): derived
 *  fresh from the stats poll + clock events every render - never stored in
 *  the messages state, so refresh/rehydrate can't clobber or duplicate it. */
export type MatchEventItem = {
  id: string;
  /** synthesized wall-clock ISO so events interleave with messages */
  createdAt: string;
  minuteLabel: string; // "55'", "45+2'", "HT"
  tag: string; // "Goal", "Booking", "Half-time", ...
  text: string;
  emphasis: "goal" | "red" | "plain";
};

export function RealtimeRoom(props: Props) {
  const { room, viewer } = props;
  // Anytime rooms (migration 0038): a discussion room with no linked fixture
  // hides the stats panel and gives the chat full width; a linked discussion
  // room shows the linked game's stats (RoomInfo.fixtureId is the linked id).
  const isDiscussion = room.kind === "discussion";
  const showStats = !isDiscussion || room.fixtureId > 0;
  const [roomState, setRoomState] = useState<RoomState>(room.state);
  // Desktop is a two-column split — chat LEFT (2fr) / stats RIGHT (1fr) via
  // lg:grid-cols-[2fr_1fr] with order-1/order-2. When showStats is false the
  // stats column drops and chat fills the full width. On mobile `tab` switches
  // Chat / Stats (only when showStats) / Call in; links live inside the stream.
  const pathname = usePathname();
  // carry the room path through sign-in so users land back in the room, not on
  // the home page (live-test review 2026-08-05)
  const signinHref = `/signin?next=${encodeURIComponent(pathname ?? "")}`;
  const [tab, setTab] = useState<
    "chat" | "stats" | "questions" | "callin" | "polls" | "facts"
  >("chat");
  // desktop chat-column tabs: Room chat | Polls (+ Questions for the
  // commentator). Polls hosts the interactive widgets so they stop consuming
  // permanent chat-column height (founder 2026-07-02, Cloud Design).
  const [centerTab, setCenterTab] = useState<
    "chat" | "questions" | "polls" | "facts"
  >("chat");
  // desktop right rail for hosts: "In the stands" (the listener view) vs
  // "The production desk" (founder 2026-09-22); hosts start at the desk
  const [deskView, setDeskView] = useState(true);
  const [messages, setMessages] = useState<ChatMessage[]>(props.initialMessages);
  const [links, setLinks] = useState<Link[]>(props.initialLinks);
  const [questions, setQuestions] = useState<Question[]>(props.initialQuestions);
  // the viewer's own question upvotes (optimistic, mirrors message votes)
  const [myQuestionVotes, setMyQuestionVotes] = useState<Record<string, 1>>(
    props.myQuestionVotes,
  );
  // latest team-news bulletin (founder 2026-09-22); DB is truth, ts-ordered
  const [bulletin, setBulletin] = useState<Bulletin | null>(props.initialBulletin);
  const [talkRequests, setTalkRequests] = useState<TalkRequest[]>(
    props.initialTalkRequests,
  );
  const [sliderAgg, setSliderAgg] = useState<SliderAggregate>(props.sliderAgg);
  const [predictionAgg, setPredictionAgg] = useState<PredictionAggregate>(props.predictionAgg);
  const [activePoll, setActivePoll] = useState<PollState>(props.activePoll);
  const [ratingsAgg, setRatingsAgg] = useState<RatingsAggregate>(props.ratingsAgg);
  const [watching, setWatching] = useState<number | null>(null);
  const [conn, setConn] = useState<ConnState>("connecting");
  const [broadcastStart, setBroadcastStart] = useState(props.initialBroadcastStart);
  const [statOverrides, setStatOverrides] = useState<StatOverrides | null>(
    props.initialStatOverrides,
  );
  const [chatOpen, setChatOpen] = useState(props.initialChatOpen);
  const [linksOpen, setLinksOpen] = useState(props.initialLinksOpen);
  // FR-27.4 room characters host switch; DB is truth, control event + snapshot
  const [charactersOn, setCharactersOn] = useState(props.initialCharactersOn);
  const [hlsUrl, setHlsUrl] = useState(props.initialHlsUrl);
  // recording pause (founder 2026-08-22): shared host state, DB is truth
  const [recordingPausedSince, setRecordingPausedSince] = useState<string | null>(
    props.initialRecordingPausedSince,
  );
  const [clockEvents, setClockEvents] = useState<ClockEventInput[]>(
    props.initialClockEvents,
  );
  // the match clock as this viewer hears it: the host's clock, minus a
  // listener's sync delay
  const [clockText, setClockText] = useState<string | undefined>(undefined);
  // the clock events that have happened on this viewer's side of that delay
  const [heardClockEvents, setHeardClockEvents] = useState<ClockEventInput[]>(
    props.initialClockEvents,
  );
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);

  // bumped when THIS viewer's talk request is resolved, so their button clears
  const [talkResolvedSignal, setTalkResolvedSignal] = useState(0);
  // call-in queue position (#N), pushed to this viewer on their own per-user
  // channel — the requester roster is never broadcast (FR-4.2). (Phase 5c)
  const [queuePosition, setQueuePosition] = useState<number | null>(null);
  const lastTalkResolvedTsRef = useRef(0); // newest talk_resolved Ably timestamp
  // call-in acceptances already acted on (auto mic), keyed by requestId, so one
  // acceptance can never open the mic twice (review 2026-08-05)
  const actedAcceptsRef = useRef<Set<string>>(new Set());
  const [leavingQueue, setLeavingQueue] = useState(false);
  const leaveQueue = useCallback(async () => {
    setLeavingQueue(true);
    try {
      const res = await fetch("/api/talk", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: room.id }),
      });
      // 404 = already resolved elsewhere; either way nothing is pending now
      if (res.ok || res.status === 404) setQueuePosition(null);
    } catch {
      /* leave the card up; the user can retry */
    } finally {
      setLeavingQueue(false);
    }
  }, [room.id]);
  // commentator-pushed stats tab (Phase 7); nonce re-applies repeated pushes
  const [pushedStatsTab, setPushedStatsTab] = useState<StatTab | null>(null);
  const [statsPushNonce, setStatsPushNonce] = useState(0);
  // reconnect resilience (M-4): rehydrate room state from the DB on a *re*connect
  const lastStateTsRef = useRef(""); // newest `state` event ts seen
  const lastRecordingTsRef = useRef(""); // newest `recording` event ts seen
  const lastOverrideTsRef = useRef(""); // newest `stat_overrides` event ts seen
  const lastBulletinTsRef = useRef(""); // newest `bulletin` event ts seen
  const lastCharactersTsRef = useRef(""); // newest `characters` event ts seen
  const lastQuestionTsRef = useRef(0); // newest question event Ably timestamp
  const pendingOverrideRef = useRef(false); // an optimistic override save is in flight
  const hasConnectedRef = useRef(false); // skip rehydrate on the first connect
  const rehydratingRef = useRef(false); // guard against overlapping rehydrates

  const appendMessage = (m: ChatMessage) =>
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  const appendLink = (l: Link) =>
    setLinks((prev) => (prev.some((x) => x.id === l.id) ? prev : [l, ...prev]));

  const isRoomCommentator = viewer?.isRoomCommentator ?? false;

  const audio = useRoomAudio({
    roomId: room.id,
    commentatorId: room.commentatorId,
    viewerId: viewer?.userId ?? null,
    isRoomCommentator,
    hlsUrl,
  });

  // product telemetry (admin insights): fire-once per mount / first transition
  const tracked = useRef({ view: false, listen: false, callin: false });
  useEffect(() => {
    if (tracked.current.view) return;
    tracked.current.view = true;
    track("room_view", { roomId: room.id });
  }, [room.id]);
  useEffect(() => {
    if (audio.listenStatus === "live" && !tracked.current.listen) {
      tracked.current.listen = true;
      track("listen_started", { roomId: room.id });
    }
  }, [audio.listenStatus, room.id]);
  useEffect(() => {
    if (audio.micStatus === "live" && !isRoomCommentator && !tracked.current.callin) {
      tracked.current.callin = true;
      track("call_in_started", { roomId: room.id });
    }
  }, [audio.micStatus, isRoomCommentator, room.id]);

  // Everything that could give a goal away (score, goal lines, stats, clock)
  // runs this many seconds behind live, so a listener on a delayed feed never
  // sees it before they hear it (founder 2026-12-12). Hosts: always 0.
  const dataDelay = matchDataDelay({
    isHost: isRoomCommentator,
    ended: roomState === "wrapped",
    radioActive: audio.radioActive,
    onAir: audio.micStatus === "live",
    syncSupported: audio.syncSupported,
    syncRequested: audio.syncRequested,
  });

  // tick locally; derivation resyncs whenever an event arrives (FR-7.3). The
  // clock is the match time the viewer is actually HEARING: it should match
  // their telly once they've synced (founder 2026-07-02). The sync sheet is the
  // one place that still needs the host's own clock (raw clockEvents).
  useEffect(() => {
    const tick = () => {
      const at = Date.now() - dataDelay * 1000;
      const heard = dataDelay > 0 ? clockEventsUntil(clockEvents, at) : clockEvents;
      const d = deriveClock(heard, at);
      setClockText(d.running ? formatClock(d.elapsedSeconds) : undefined);
      setHeardClockEvents((prev) =>
        prev.length === heard.length && prev.every((e, i) => e === heard[i]) ? prev : heard,
      );
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [clockEvents, dataDelay]);
  // the stage named beside that clock (Half-time...). Everything the stage
  // unlocks still follows roomState, in real time.
  const heardState = dataDelay > 0 ? stateAfterEvents(roomState, heardClockEvents) : roomState;

  // lock-screen metadata + controls (FR-5.1)
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    if (audio.listenStatus === "live") {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${room.home} vs ${room.away}`,
        artist: room.commentatorUsername,
        artwork: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
      });
      navigator.mediaSession.playbackState = "playing";
      // Listeners only. For a HOST these handlers are a foot-gun: stopListening()
      // runs the full disconnect, which unpublishes their mic — so a laptop media
      // key, a headset button, the iOS lock screen or a car stereo would silently
      // END THE BROADCAST. Hosts stop the mic from their own controls.
      // (pre-live review 2026-08-05)
      if (!isRoomCommentator) {
        navigator.mediaSession.setActionHandler("pause", () => {
          void audio.stopListening();
        });
        navigator.mediaSession.setActionHandler("play", () => {
          void audio.startListening();
        });
      }
    } else {
      navigator.mediaSession.playbackState =
        audio.listenStatus === "idle" ? "paused" : "none";
    }
    return () => {
      // page-global handlers must die with the room — a lock-screen
      // "play" after navigating away would resurrect audio with no UI
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.metadata = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    audio.listenStatus,
    room.home,
    room.away,
    room.commentatorUsername,
    isRoomCommentator,
  ]);

  // listener metrics (FR-9.4): one durable segment per listening session, with
  // a heartbeat so the stale sweep can close sessions a tab-close beacon missed.
  // Fire-and-forget — never blocks audio. The commentator broadcasts, not listens.
  const listenSegIdRef = useRef<string | null>(null);
  const listenMode: "live" | "radio" | null = isRoomCommentator
    ? null
    : audio.radioActive
      ? "radio"
      : audio.listenStatus === "live"
        ? "live"
        : null;
  useEffect(() => {
    if (!listenMode) return;
    let alive = true;
    void fetch("/api/listen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start", roomId: room.id, mode: listenMode }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (alive) listenSegIdRef.current = (d?.id as string) ?? null;
      })
      .catch(() => {});
    const hb = setInterval(() => {
      const id = listenSegIdRef.current;
      if (id) {
        void fetch("/api/listen", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "heartbeat", id }),
        }).catch(() => {});
      }
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(hb);
      const id = listenSegIdRef.current;
      listenSegIdRef.current = null;
      if (id) stopListenSegment(id);
    };
  }, [listenMode, room.id]);

  // close the open segment on tab-close / refresh (React doesn't unmount then)
  useEffect(() => {
    const onHide = () => {
      const id = listenSegIdRef.current;
      if (id) stopListenSegment(id);
    };
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  async function leaveAir() {
    await audio.stopMic();
    await fetch("/api/talk/leave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id }),
    });
  }

  async function removeSpeaker(identity: string) {
    // the response was ignored, so a failed end-call looked identical to a
    // successful one — the ✕ appeared to do nothing (founder 2026-08-05)
    const res = await fetch("/api/talk/leave", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, userId: identity }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body = res ? await res.json().catch(() => ({})) : {};
      roomToast(body.error ?? "Couldn't end that call. Try again.");
      return;
    }
    // the server confirmed the call is over: drop the chip now rather than
    // waiting on LiveKit events that can race (stale LIVE pill, 2026-08-21)
    audio.dropSpeaker(identity);
  }

  useEffect(() => {
    const client = new Ably.Realtime({
      authUrl: `/api/ably/token?room=${room.id}`,
      authMethod: "GET",
    });

    // Rebuild reconcilable state from the DB after a reconnect (M-4, golden
    // rule 5). Control/private rewind covers brief blips; this covers longer
    // drops where the rewind window was overrun.
    const rehydrate = async () => {
      if (rehydratingRef.current) return;
      rehydratingRef.current = true;
      const tsBefore = lastStateTsRef.current;
      const ovTsBefore = lastOverrideTsRef.current;
      const recTsBefore = lastRecordingTsRef.current;
      const bulTsBefore = lastBulletinTsRef.current;
      const qTsBefore = lastQuestionTsRef.current;
      const charTsBefore = lastCharactersTsRef.current;
      try {
        const res = await fetch(`/api/rooms/${room.id}/snapshot`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const s = (await res.json()) as {
          state: RoomState;
          sliderAgg: SliderAggregate;
          predictionAgg: PredictionAggregate;
          activePoll: PollState;
          ratingsAgg: RatingsAggregate;
          broadcastStart: string | null;
          chatOpen: boolean;
          linksOpen: boolean;
          charactersOn?: boolean;
          hlsUrl: string | null;
          recordingPausedSince?: string | null;
          clockEvents: ClockEventInput[];
          messages: ChatMessage[];
          links: Link[];
          questions: Question[];
          talkRequests: TalkRequest[];
          statOverrides: StatOverrides | null;
          bulletin?: Bulletin | null;
        };
        // don't clobber a newer `state` control event that landed mid-fetch
        if (lastStateTsRef.current === tsBefore) setRoomState(s.state);
        // restore commentator Info/Line-up corrections, unless a fresher
        // `stat_overrides` push arrived during the fetch or our own save is still
        // in flight (its write may not have committed before the snapshot read)
        if (!pendingOverrideRef.current && lastOverrideTsRef.current === ovTsBefore)
          setStatOverrides(s.statOverrides ?? null);
        setSliderAgg(s.sliderAgg);
        setPredictionAgg(s.predictionAgg);
        setActivePoll(s.activePoll);
        setRatingsAgg(s.ratingsAgg);
        // backfill chat + links missed during a drop longer than the rewind
        // window (M-4). Snapshot rows are authoritative (fresher vote/hidden state).
        setMessages((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          for (const m of s.messages ?? []) byId.set(m.id, m);
          return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
        });
        setLinks((prev) => {
          const byId = new Map(prev.map((l) => [l.id, l]));
          for (const l of s.links ?? []) byId.set(l.id, l);
          return [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
        });
        setBroadcastStart(s.broadcastStart);
        setChatOpen(s.chatOpen);
        setLinksOpen(s.linksOpen);
        // a `characters` event that landed mid-fetch is newer than the read
        if (s.charactersOn !== undefined && lastCharactersTsRef.current === charTsBefore)
          setCharactersOn(s.charactersOn);
        setHlsUrl(s.hlsUrl);
        // same guard as `state`: a pause/resume that landed mid-fetch is newer
        // than the snapshot that was read before it
        if (lastRecordingTsRef.current === recTsBefore)
          setRecordingPausedSince(s.recordingPausedSince ?? null);
        setClockEvents((prev) => {
          const merged = [...prev];
          for (const e of s.clockEvents ?? []) {
            if (
              !merged.some(
                (x) => x.action === e.action && x.server_ts === e.server_ts,
              )
            )
              merged.push(e);
          }
          return merged;
        });
        // questions are public now (0054): everyone re-syncs the list - but
        // only when no live question event landed mid-fetch (the same guard
        // the bulletin gets below; a snapshot read before the event is older
        // than the state it would replace, review finding)
        if (lastQuestionTsRef.current === qTsBefore)
          setQuestions(s.questions ?? []);
        // same guard as `state`: a bulletin pushed mid-fetch is newer than the
        // snapshot that was read before it
        if (lastBulletinTsRef.current === bulTsBefore)
          setBulletin(s.bulletin ?? null);
        if (viewer?.isModerator) {
          setTalkRequests(s.talkRequests ?? []);
        }
      } catch {
        // best-effort; channel rewind also helps recover
      } finally {
        rehydratingRef.current = false;
      }
    };

    client.connection.on("connected", () => {
      setConn("connected");
      // skip the very first connect — SSR already delivered fresh state
      if (hasConnectedRef.current) {
        void rehydrate();
        // enter/leave events fired during the drop were missed, so the watch
        // count is stale — recompute it from the freshly-synced presence set
        void refreshPresence();
      }
      hasConnectedRef.current = true;
    });
    client.connection.on(["disconnected", "suspended", "failed"], () =>
      setConn("broken"),
    );

    const chat = client.channels.get(`room:${room.id}:chat`, {
      params: { rewind: "50" },
    });
    const linksCh = client.channels.get(`room:${room.id}:links`, {
      params: { rewind: "25" },
    });
    const control = client.channels.get(`room:${room.id}:control`, {
      // 6 event types multiplex here; a small window drops the state/clock
      // event under slider churn, so replay deep enough to recover (M-4)
      params: { rewind: "100" },
    });

    chat.subscribe("message", (msg) => appendMessage(msg.data as ChatMessage));
    chat.subscribe("vote", (msg) => {
      const { messageId, up, down, score } = msg.data as {
        messageId: string;
        up: number;
        down: number;
        score: number;
      };
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, up_count: up, down_count: down, score }
            : m,
        ),
      );
    });
    // an author deleted their own message — tombstone it for everyone
    chat.subscribe("delete", (msg) => {
      const { messageId } = msg.data as { messageId: string };
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                body: "[deleted]",
                deleted_at: new Date().toISOString(),
                link_url: null,
                link_title: null,
                link_image: null,
                link_domain: null,
              }
            : m,
        ),
      );
    });
    chat.subscribe("hide", (msg) => {
      const { messageId, hiddenBy } = msg.data as {
        messageId: string;
        hiddenBy: ChatMessage["hidden_by"];
      };
      // also blank the body so hidden text doesn't linger in state/DOM
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, hidden_by: hiddenBy, body: "" } : m,
        ),
      );
    });

    // Ask the Gantry is public (founder 2026-09-22): question events ride the
    // chat channel so every listener - anon included - sees the list move.
    // Every handler stamps lastQuestionTsRef so a rehydrate whose fetch raced
    // one of these events can tell its snapshot is already stale.
    chat.subscribe("question", (msg) => {
      lastQuestionTsRef.current = Math.max(
        lastQuestionTsRef.current,
        msg.timestamp ?? 0,
      );
      const q = msg.data as Question;
      setQuestions((prev) =>
        prev.some((x) => x.id === q.id) ? prev : [q, ...prev],
      );
    });
    chat.subscribe("question_update", (msg) => {
      lastQuestionTsRef.current = Math.max(
        lastQuestionTsRef.current,
        msg.timestamp ?? 0,
      );
      const { questionId, status, answeredAt } = msg.data as {
        questionId: string;
        status: Question["status"];
        answeredAt: string | null;
      };
      setQuestions((prev) =>
        status === "dismissed"
          ? prev.filter((q) => q.id !== questionId)
          : prev.map((q) =>
              q.id === questionId ? { ...q, status, answered_at: answeredAt } : q,
            ),
      );
    });
    chat.subscribe("question_vote", (msg) => {
      lastQuestionTsRef.current = Math.max(
        lastQuestionTsRef.current,
        msg.timestamp ?? 0,
      );
      const { questionId, up, score } = msg.data as {
        questionId: string;
        up: number;
        score: number;
      };
      setQuestions((prev) =>
        prev.map((q) =>
          q.id === questionId ? { ...q, up_count: up, score } : q,
        ),
      );
    });

    linksCh.subscribe("link", (msg) => appendLink(msg.data as Link));
    linksCh.subscribe("vote", (msg) => {
      const { linkId, up, down, score, hidden } = msg.data as {
        linkId: string;
        up: number;
        down: number;
        score: number;
        hidden: boolean;
      };
      setLinks((prev) =>
        prev.map((l) =>
          l.id === linkId
            ? { ...l, up_count: up, down_count: down, score, hidden }
            : l,
        ),
      );
    });

    control.subscribe("state", (msg) => {
      const { state, ts } = msg.data as { state: RoomState; ts?: string };
      // rewind can replay history — never let an older event win. The ts lives
      // in a ref so rehydrate() can tell if a newer state landed mid-fetch (M-4)
      if (ts && ts < lastStateTsRef.current) return;
      if (ts) lastStateTsRef.current = ts;
      setRoomState(state);
      if (state === "wrapped") {
        // a completed session earns the gentle install prompt (FR-5.2)
        try {
          localStorage.setItem("fc_session_completed", "1");
        } catch {}
      }
    });
    control.subscribe("slider", (msg) => {
      setSliderAgg(msg.data as SliderAggregate);
    });
    control.subscribe("prediction", (msg) => {
      setPredictionAgg(msg.data as PredictionAggregate);
    });
    control.subscribe("poll", (msg) => {
      setActivePoll(msg.data as PollState);
    });
    control.subscribe("ratings", (msg) => {
      setRatingsAgg(msg.data as RatingsAggregate);
    });
    control.subscribe("broadcast_start", (msg) => {
      setBroadcastStart((msg.data as { broadcastStart: string | null }).broadcastStart);
    });
    control.subscribe("features", (msg) => {
      const { chatOpen: c, linksOpen: l } = msg.data as {
        chatOpen: boolean;
        linksOpen: boolean;
      };
      setChatOpen(c);
      setLinksOpen(l);
    });
    control.subscribe("characters", (msg) => {
      const d = msg.data as { on: boolean; ts?: string };
      // rewind can replay history: an older switch never wins
      if (d.ts && d.ts < lastCharactersTsRef.current) return;
      if (d.ts) lastCharactersTsRef.current = d.ts;
      setCharactersOn(d.on);
    });
    control.subscribe("radio", (msg) => {
      setHlsUrl((msg.data as { url: string }).url);
    });
    control.subscribe("recording", (msg) => {
      const d = msg.data as { paused: boolean; since: string | null; at?: string };
      // rewind can replay history: never let an older pause/resume win
      if (d.at && d.at < lastRecordingTsRef.current) return;
      if (d.at) lastRecordingTsRef.current = d.at;
      setRecordingPausedSince(d.paused ? d.since : null);
    });
    control.subscribe("clock", (msg) => {
      const e = msg.data as ClockEventInput;
      setClockEvents((prev) =>
        // rewind can replay events the server already gave us — dedupe
        prev.some(
          (x) => x.action === e.action && x.server_ts === e.server_ts,
        )
          ? prev
          : [...prev, e],
      );
    });
    // a talk request leaving "pending" (dismiss/accept/complete) reaches the
    // requester on THEIR OWN per-user channel, so their button re-enables (M-10)
    // without the shared control channel leaking who requested + was dismissed
    // (FR-4.2). Only signed-in users ever have a pending request.
    if (viewer?.userId) {
      const mine = client.channels.get(`room:${room.id}:user:${viewer.userId}`, {
        params: { rewind: "5" },
      });
      // anything older than this attach is a rewind replay, never a live accept
      const attachedAt = Date.now();
      mine.subscribe("talk_resolved", (msg) => {
        setTalkResolvedSignal((n) => n + 1);
        setQueuePosition(null); // left pending (accepted/dismissed) → no longer queued
        // remember when we left the queue so a racing/stale queue_position
        // (concurrent accept+withdraw, or rewind replay) can't flip the UI
        // back to "In line #N" (audit 2026-07-02)
        lastTalkResolvedTsRef.current = msg.timestamp ?? Date.now();
        // accept carries status:"accepted" → put them on air INSTANTLY (no
        // "Go on air" tap; founder 2026-08-05). Handled in an effect so the mic
        // call always uses the current audio engine, never a stale closure.
        // HOT-MIC GUARDS. This channel attaches with rewind, so a reload, a
        // back-nav or a second tab replays past messages — and auto-opening a
        // microphone from a replayed acceptance (possibly of a call that already
        // ended) would be a serious surprise. Two independent guards:
        //  1. only messages DELIVERED AFTER this attach can auto-start (a replay
        //     always carries its original, older timestamp);
        //  2. each acceptance is consumed once, keyed by requestId.
        // A replayed accept falls back to the explicit "Go on air" button.
        const d = msg.data as { status?: string; requestId?: string } | null;
        const ts = msg.timestamp ?? 0;
        if (
          d?.status === "accepted" &&
          d.requestId &&
          ts >= attachedAt &&
          !actedAcceptsRef.current.has(d.requestId)
        ) {
          actedAcceptsRef.current.add(d.requestId);
          setAcceptedNonce((n) => n + 1);
        }
      });
      mine.subscribe("queue_position", (msg) => {
        if ((msg.timestamp ?? 0) < lastTalkResolvedTsRef.current) return; // stale
        const pos = (msg.data as { position?: number } | null)?.position;
        setQueuePosition(typeof pos === "number" ? pos : null);
      });
    }
    // commentator pushed a stats tab to everyone (Phase 7); bump the nonce on
    // every push so re-pushing the same tab still re-applies
    control.subscribe("stats_tab", (msg) => {
      // rename out of the outer mobile-nav `tab` state to avoid shadowing
      const { tab: pushedTab } = msg.data as { tab: StatTab; ts?: string };
      setPushedStatsTab(pushedTab);
      setStatsPushNonce((n) => n + 1);
    });

    // commentator corrected the Info / Line-ups panels (Phase 11)
    control.subscribe("stat_overrides", (msg) => {
      const { overrides, ts } = msg.data as { overrides: StatOverrides | null; ts?: string };
      if (ts && ts < lastOverrideTsRef.current) return; // ignore an out-of-order push
      if (ts) lastOverrideTsRef.current = ts;
      setStatOverrides(overrides);
    });

    // host pushed a team-news bulletin (founder 2026-09-22): persisted +
    // ts-ordered like stat_overrides, so rewind replays can't regress it
    control.subscribe("bulletin", (msg) => {
      const { bulletin: b, ts } = msg.data as { bulletin: Bulletin; ts?: string };
      if (ts && ts < lastBulletinTsRef.current) return;
      if (ts) lastBulletinTsRef.current = ts;
      setBulletin(b);
    });

    // private channel: only the room commentator/admin holds the capability
    if (viewer?.isModerator) {
      const priv = client.channels.get(`room:${room.id}:private`, {
        // rewind so question/talk events sent during a brief commentator drop
        // are replayed on reattach (M-4); the token grants history on private
        params: { rewind: "50" },
      });
      // question events moved to the public chat channel (0054); the private
      // channel now carries only the talk queue
      priv.subscribe("talk_request", (msg) => {
        const r = msg.data as TalkRequest;
        setTalkRequests((prev) =>
          prev.some((x) => x.id === r.id) ? prev : [...prev, r],
        );
      });
      priv.subscribe("talk_update", (msg) => {
        const { requestId } = msg.data as { requestId: string };
        setTalkRequests((prev) => prev.filter((r) => r.id !== requestId));
      });
    }

    // hoisted so the reconnect handler above can recompute the count too
    async function refreshPresence() {
      const members = await chat.presence.get();
      setWatching(members.length);
    }
    chat.presence.subscribe(["enter", "leave"], refreshPresence);
    chat.presence.enter().then(refreshPresence).catch(() => {});

    return () => {
      chat.presence.leave().catch(() => {});
      client.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id, viewer?.isModerator, viewer?.userId]);

  const isLive = ["live_1h", "live_2h", "extra_time"].includes(roomState);
  const audioLive = INPUTS_OPEN.includes(roomState);
  // host-facing activity number: room characters' questions never count
  // toward it (FR-27.3), though they still appear in the list
  const newQuestionCount = questions.filter(
    (q) => q.status === "new" && !q.author?.is_character,
  ).length;

  // Audio autoplay (founder 2026-08-05): once a listener has listened on this
  // browser, start the commentary automatically whenever the host is live — no
  // manual Play tap each visit. Browsers that forbid gesture-less audio (iOS
  // Safari) come back "blocked" and get a one-tap overlay instead.
  // Listening is the entire point of the room, and most browsers block audio
  // that starts without a tap. So EVERY listener who lands in a live room and
  // isn't already hearing it gets one unmistakable, non-dismissable gate until
  // they tap (founder 2026-08-05). No browser detection: if audio is playing
  // the gate never shows, and if it isn't, the tap is what makes it play.
  // Once they've listened, a deliberate pause is respected (no re-gate).
  // bumped when the host accepts this listener's call-in; the effect below puts
  // them straight on air (founder 2026-08-05: no "Go on air" step)
  const [acceptedNonce, setAcceptedNonce] = useState(0);
  // this account is on air in ANOTHER tab/device, so this one stays a listener
  const [onAirElsewhere, setOnAirElsewhere] = useState(false);
  // hold the claim while genuinely publishing; release it the moment we stop so
  // another device can take over
  useEffect(() => {
    if (audio.micStatus !== "live") {
      releaseOnAirClaim(room.id);
      return;
    }
    setOnAirElsewhere(false);
    refreshOnAirClaim(room.id);
    const id = setInterval(() => refreshOnAirClaim(room.id), 5000);
    return () => {
      clearInterval(id);
      releaseOnAirClaim(room.id);
    };
  }, [audio.micStatus, room.id]);
  // only true WHILE the auto-start is in flight, so a failed attempt can never
  // strand the caller on a non-interactive "Putting you on air…" pill
  const [autoOnAir, setAutoOnAir] = useState(false);
  useEffect(() => {
    if (acceptedNonce === 0) return;
    // ONE DEVICE ON AIR PER ACCOUNT (founder 2026-08-05). The accept lands on
    // the per-user channel, which EVERY tab/device of this account subscribes
    // to — so without a claim they would all open a microphone at once. First
    // one to claim wins; the others stay listeners and say so.
    if (!claimOnAir(room.id)) {
      setOnAirElsewhere(true);
      return;
    }
    audio.markAccepted(); // publish-capable even if they'd dropped off LiveKit
    setAutoOnAir(true);
    // WATCHDOG: the auto-start calls getUserMedia with no user gesture, and a
    // browser showing an unanswered permission prompt leaves that promise
    // PENDING FOREVER — which froze the caller on "Putting you on air…" and
    // never published, so the host never saw them. Give up after 10s and fall
    // back to the tappable button, whose tap is a real gesture and prompts
    // properly (founder 2026-08-05).
    const watchdog = setTimeout(() => {
      setAutoOnAir(false);
      audio.cancelMicStart();
      // a hang leaves no exception and no failed request, so it would be
      // invisible without this — it's what stranded callers on "Putting you on
      // air" with nothing in diagnostics to show for it
      track("callin_mic_timeout", {
        roomId: room.id,
        props: { after: "10s", stage: "auto-start on accept" },
      });
    }, 10_000);
    void audio.startMic(false).finally(() => {
      clearTimeout(watchdog);
      setAutoOnAir(false);
    });
    return () => clearTimeout(watchdog);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptedNonce]);

  // Gate escape hatch: if audio genuinely can't start (a network that blocks
  // WebRTC, a token error), a non-dismissable gate would lock them out of chat,
  // stats and the radio fallback too. After repeated failures we offer a way
  // past it — the gate stays mandatory on the happy path (review 2026-08-05).
  const [gateOverridden, setGateOverridden] = useState(false);
  const [gateFails, setGateFails] = useState(0);
  const [autoInFlight, setAutoInFlight] = useState(false);
  const prevListenStatusRef = useRef(audio.listenStatus);
  useEffect(() => {
    const prev = prevListenStatusRef.current;
    prevListenStatusRef.current = audio.listenStatus;
    // A failed connect ("error") AND an involuntary drop ("live" -> "idle", what
    // RoomEvent.Disconnected produces) both count. Without the drop case a
    // listener whose connection blips mid-match got the un-dismissable gate with
    // the escape link permanently out of reach (pre-live review 2026-08-05).
    if (
      audio.listenStatus === "error" ||
      (prev === "live" && audio.listenStatus === "idle")
    ) {
      setGateFails((n) => n + 1);
    }
  }, [audio.listenStatus]);
  // Gate whenever the show is live and this listener isn't hearing it — unless
  // they deliberately stopped. No browser detection and no "already listened"
  // latch: an involuntary drop or a blocked autostart re-gates them, which is
  // the point (they'd otherwise sit in silence).
  // A connect that hangs (Brave stalling WebRTC) used to leave the status on
  // "connecting" with the gate unmounted - it flashed once and never came back
  // (live-test 2026-08-21). Debounced so a quick successful start or a mid-show
  // reconnect blip never flashes the overlay, but a genuinely stuck connect
  // resurfaces the gate with its Connecting state instead of a silent void.
  const [connectingLong, setConnectingLong] = useState(false);
  useEffect(() => {
    if (audio.listenStatus !== "connecting") {
      setConnectingLong(false);
      return;
    }
    const t = setTimeout(() => setConnectingLong(true), 4000);
    return () => clearTimeout(t);
  }, [audio.listenStatus]);
  // Brave ships a real detection API; Shields blocking WebRTC is the one
  // browser-specific failure a listener can actually fix themselves
  const [isBrave, setIsBrave] = useState(false);
  useEffect(() => {
    const b = (navigator as unknown as { brave?: { isBrave?: () => Promise<boolean> } }).brave;
    if (b?.isBrave) void b.isBrave().then((v) => setIsBrave(!!v)).catch(() => {});
  }, []);
  const showAudioGate =
    !isRoomCommentator &&
    audioLive &&
    !audio.radioActive &&
    !audio.userStopped &&
    !gateOverridden &&
    ((audio.listenStatus === "idle" && !autoInFlight) ||
      audio.listenStatus === "error" ||
      (audio.listenStatus === "connecting" && connectingLong));
  // "How this works" listener walkthrough (desktop header button / mobile FAQ)
  const [helpOpen, setHelpOpen] = useState(false);
  const roomToast = useToast();
  // typing in chat on mobile: hide the tab bar so the composer sits directly on
  // the keyboard and the message list keeps the rest (founder 2026-08-05)
  const [composerFocused, setComposerFocused] = useState(false);
  const autoTriedRef = useRef(false);
  // any successful listen (first manual tap OR a later autostart) records the
  // per-browser opt-in
  useEffect(() => {
    if (audio.listenStatus === "live") {
      try {
        localStorage.setItem("fc_autoplay_ok", "1");
      } catch {}
    }
  }, [audio.listenStatus]);
  // Has this page been LOOKED AT since it loaded? Autostart is gated on it
  // (founder 2026-08-21): a context that has never been visible - a restored
  // background tab, an embedded webview, a hidden automation pane - must never
  // begin playing on its own; that is exactly how a hidden pane fed a host's
  // speakers into his mic during the live test. A listener who opened the room
  // with eyes on it and then pocketed the phone HAS been visible, so the
  // show still starts in their pocket, and backgrounded/locked playback of an
  // already-running stream is untouched (that is continuation, not a start).
  const [everVisible, setEverVisible] = useState(false);
  useEffect(() => {
    const mark = () => {
      if (document.visibilityState === "visible") setEverVisible(true);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, []);

  // attempt the silent autostart while the host is broadcasting (listeners only)
  useEffect(() => {
    if (!audioLive) {
      autoTriedRef.current = false; // re-arm for a host stop → restart
      return;
    }
    if (isRoomCommentator) return; // commentators publish, never auto-listen
    if (audio.radioActive) return; // radio is a separate explicit choice
    if (audio.listenStatus !== "idle") return; // already live/connecting
    if (autoTriedRef.current) return; // one attempt; respect a manual stop
    // never consume the attempt while unseen: when a never-visible tab is
    // finally brought forward, everVisible flips and this effect re-runs, so
    // the listener still gets the no-tap start at that moment
    if (!everVisible) return;
    let optedIn = false;
    try {
      optedIn = localStorage.getItem("fc_autoplay_ok") === "1";
    } catch {}
    if (!optedIn) return; // first-ever visit uses the normal Play button
    autoTriedRef.current = true;
    // suppress the gate while this attempt runs, so a browser that CAN autoplay
    // doesn't flash the full-screen gate before the audio takes over
    setAutoInFlight(true);
    void audio.tryAutostart().then((started) => {
      // a start nobody tapped for is never silent in the UI (founder 2026-08-21)
      if (started) roomToast("Listening resumed", "info");
    }).finally(() => setAutoInFlight(false));
  }, [
    audioLive,
    isRoomCommentator,
    audio.radioActive,
    audio.listenStatus,
    audio.tryAutostart,
    everVisible,
    roomToast,
  ]);

  // Phase 7: poll live match detail (faster cadence while live); push a tab
  const { stats: latestStats, error: statsError } = useFixtureStats({
    fixtureId: room.fixtureId,
    live: isLive,
  });
  // everything below shows THIS one, never latestStats
  const matchStats = useDelayed(latestStats, dataDelay);
  // updates have stalled if a poll is failing while the match is live (clears on
  // the next good poll); distinct from the route's own last-good `stale` flag
  const statsOutage = isLive && statsError !== null;

  // Phase 11: pre-game league table + form (slow-changing, separate cached proxy)
  const { history: matchHistory, loading: historyLoading } = useMatchHistory(
    room.fixtureId,
  );

  // Phase 11: Fotmob profile links for lineup players, resolved once the lineup
  // appears (background, cached server-side per player).
  const fotmobLinks = useFotmobLinks(room.id, room.fixtureId, matchStats?.lineups);

  // Phase 11: apply the commentator's Info / Line-up corrections on top of the
  // live Sportmonks data before anything renders or rates them.
  const displayStats = useMemo(
    () => (matchStats ? applyStatOverrides(matchStats, statOverrides) : matchStats),
    [matchStats, statOverrides],
  );
  const saveStatOverrides = (next: StatOverrides) => {
    setStatOverrides(next); // optimistic; the control echo confirms for everyone
    pendingOverrideRef.current = true; // guard against a mid-save reconnect clobbering this
    void fetch(`/api/rooms/${room.id}/overrides`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    })
      .catch(() => {})
      .finally(() => {
        pendingOverrideRef.current = false;
      });
  };

  // live scoreline from the stats poll, falling back to the page-load value so a
  // goal during the session updates the header. The CLOCK stays event-sourced
  // (golden rule 6) — only the score tracks the provider here.
  // null = held back: a saved sync delay has not passed since this page loaded,
  // so we can't yet say what the score was back then.
  const scoreHeld = matchStats === null && dataDelay > 0;
  const liveHome = scoreHeld ? null : (matchStats?.score.home ?? room.homeScore);
  const liveAway = scoreHeld ? null : (matchStats?.score.away ?? room.awayScore);

  // rateable players (FR-12.3): starters + subs from the (corrected) lineup
  const ratingPlayers = useMemo<RatingPlayer[]>(() => {
    const out: RatingPlayer[] = [];
    const lu = displayStats?.lineups;
    for (const side of ["home", "away"] as const) {
      const s = lu?.[side];
      if (!s) continue;
      for (const p of s.starters)
        if (p.playerId != null) out.push({ playerId: p.playerId, name: p.name, side, starter: true });
      for (const p of s.bench)
        if (p.playerId != null) out.push({ playerId: p.playerId, name: p.name, side, starter: false });
    }
    return out;
  }, [displayStats]);
  const pushStatsTab = (tab: StatTab) => {
    void fetch("/api/stats-tab", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, tab }),
    }).catch(() => {});
  };

  function handleRequestHandled(id: string, _status: "accepted" | "dismissed") {
    setTalkRequests((prev) => prev.filter((r) => r.id !== id));
  }

  // ------- Ask the Gantry (public questions, founder 2026-09-22) -------

  /** Match minute at a wall-clock instant, from the event-sourced clock
   *  (client-side derivation - golden rule 6). Only events BEFORE the instant
   *  count - deriveClock over the full list would let a later period (or the
   *  final whistle) rewrite history: every 1H badge would read 45' after 2H
   *  started and every minute would vanish at full time (review finding).
   *  Null when the clock wasn't running then. */
  const minuteAt = useCallback(
    (iso: string): string | null => {
      const at = new Date(iso).getTime();
      if (Number.isNaN(at)) return null;
      const prior = clockEvents.filter(
        (e) => new Date(e.server_ts).getTime() <= at,
      );
      const d = deriveClock(prior, at);
      return d.running ? `${Math.floor(d.elapsedSeconds / 60)}'` : null;
    },
    [clockEvents],
  );

  const voteQuestion = (questionId: string, value: 1 | 0) => {
    if (!viewer) return;
    // optimistic, with rollback on failure (the vote() pattern)
    const prevVotes = myQuestionVotes;
    const delta = value === 1 ? 1 : -1;
    setMyQuestionVotes((prev) => {
      const next = { ...prev };
      if (value === 1) next[questionId] = 1;
      else delete next[questionId];
      return next;
    });
    setQuestions((prev) =>
      prev.map((q) =>
        q.id === questionId
          ? { ...q, up_count: Math.max(0, q.up_count + delta) }
          : q,
      ),
    );
    void fetch("/api/questions/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionId, value }),
    })
      .then((res) => {
        if (!res.ok) throw new Error("vote failed");
      })
      .catch(() => {
        setMyQuestionVotes(prevVotes);
        setQuestions((prev) =>
          prev.map((q) =>
            q.id === questionId
              ? { ...q, up_count: Math.max(0, q.up_count - delta) }
              : q,
          ),
        );
      });
  };

  const askQuestion = async (body: string): Promise<boolean> => {
    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: room.id, body }),
      });
      if (!res.ok) return false;
      const { question } = (await res.json()) as { question: Question };
      setQuestions((prev) =>
        prev.some((x) => x.id === question.id) ? prev : [question, ...prev],
      );
      return true;
    } catch {
      return false;
    }
  };

  const setQuestionStatus = (
    questionId: string,
    status: "acknowledged" | "dismissed",
  ) => {
    // optimistic with ROLLBACK (the voteQuestion pattern): a failed PATCH
    // must not leave the host's list silently out of sync with the room
    let rollback: Question[] | null = null;
    setQuestions((prev) => {
      rollback = prev;
      return status === "dismissed"
        ? prev.filter((q) => q.id !== questionId)
        : prev.map((q) =>
            q.id === questionId
              ? { ...q, status, answered_at: new Date().toISOString() }
              : q,
          );
    });
    void fetch("/api/questions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionId, status }),
    })
      .then((res) => {
        if (!res.ok) throw new Error("status change failed");
      })
      .catch(() => {
        if (rollback) setQuestions(rollback);
      });
  };

  /** FR-27.4 production desk "Characters: on/off". Optimistic; the server's
   *  `characters` control event keeps co-hosts in step. */
  const toggleCharacters = async (next: boolean): Promise<boolean> => {
    const prev = charactersOn;
    setCharactersOn(next);
    try {
      const res = await fetch(`/api/rooms/${room.id}/characters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: next }),
      });
      if (!res.ok) throw new Error("characters toggle failed");
      return true;
    } catch {
      setCharactersOn(prev);
      roomToast(`Couldn't switch characters ${next ? "on" : "off"}.`);
      return false;
    }
  };

  const pushBulletin = async (body: string): Promise<boolean> => {
    try {
      const res = await fetch(`/api/rooms/${room.id}/bulletin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!res.ok) return false;
      const { bulletin: b } = (await res.json()) as { bulletin: Bulletin };
      if (b.createdAt > lastBulletinTsRef.current)
        lastBulletinTsRef.current = b.createdAt;
      setBulletin(b);
      return true;
    } catch {
      return false;
    }
  };

  // ------- match events -> chat stream (founder 2026-09-22) -------

  /** Wall-clock instant for a match minute, inverted from the event-sourced
   *  clock. Mirrors deriveClock exactly (review findings): display elapsed T
   *  = base + (wall - periodStart)/1000 + adjustSum, so wall = periodStart +
   *  (T - base - adjustSum)*1000, where adjustSum counts only the adjust
   *  events INSIDE the anchoring period. Minute M covers elapsed
   *  [(M-1)*60, M*60) - anchor at the minute's START, or a 45+2 goal would
   *  sort after the half-time whistle it beat. Returns null (caller falls
   *  back to a STABLE first-seen stamp) when there is no clock yet or the
   *  minute lies ahead of the room clock - never a moving Date.now() clamp,
   *  which re-stamped items every poll and made them leapfrog the stream. */
  const wallTimeForMinute = useCallback(
    (minute: number, extraMinute: number | null): string | null => {
      const ordered = [...clockEvents].sort((a, b) =>
        a.server_ts.localeCompare(b.server_ts),
      );
      const starts = ordered.filter((e) =>
        ["start1h", "start2h", "start_et"].includes(e.action),
      );
      if (starts.length === 0) return null;
      const base =
        minute > 90 && starts.some((e) => e.action === "start_et")
          ? { action: "start_et", offset: 90 * 60 }
          : minute > 45 && starts.some((e) => e.action === "start2h")
            ? { action: "start2h", offset: 45 * 60 }
            : { action: "start1h", offset: 0 };
      const start = starts.find((e) => e.action === base.action);
      if (!start) return null;
      const nextStart = starts.find((e) => e.server_ts > start.server_ts);
      const adjustSum = ordered
        .filter(
          (e) =>
            e.action === "adjust" &&
            e.server_ts > start.server_ts &&
            (!nextStart || e.server_ts < nextStart.server_ts),
        )
        .reduce((s, e) => s + (e.offset_seconds ?? 0), 0);
      const targetElapsed = (minute + (extraMinute ?? 0) - 1) * 60;
      const secondsIntoPeriod = targetElapsed - base.offset - adjustSum;
      const wall =
        new Date(start.server_ts).getTime() + Math.max(0, secondsIntoPeriod) * 1000;
      if (wall > Date.now()) return null;
      return new Date(wall).toISOString();
    },
    [clockEvents],
  );

  // stable first-seen stamps for events the clock can't place (no kick-off
  // tapped yet, or the provider minute runs ahead of the room clock): assigned
  // once per event and reused, so items never re-stamp and leapfrog the feed
  const eventFallbackRef = useRef<Map<string, string>>(new Map());

  /** Goals, cards and subs from the (corrected) stats payload plus the room's
   *  own clock landmarks (kick-off, half-time, full time), each with a
   *  synthesized wall time, ready to interleave into the stream. Recomputed
   *  from the CURRENT arrays every time, so provider re-stamps can't
   *  double-post and nothing needs to survive a snapshot refresh. */
  const matchEventItems = useMemo<MatchEventItem[]>(() => {
    if (isDiscussion) return [];
    const out: MatchEventItem[] = [];
    // room names first (the zeros contract's placeholders are literal
    // "Home"/"Away"); a linked discussion room has empty room names, so the
    // provider's real names take over there (review findings)
    const homeName = room.home || displayStats?.home.name || "Home";
    const awayName = room.away || displayStats?.away.name || "Away";

    const scoreText = (result: string | null): string | null => {
      const m = result?.match(/^(\d+)\s*-\s*(\d+)$/);
      return m ? `${homeName} ${m[1]}, ${awayName} ${m[2]}` : null;
    };

    const stableFallback = (key: string): string => {
      const cache = eventFallbackRef.current;
      const hit = cache.get(key);
      if (hit) return hit;
      const iso = new Date().toISOString();
      cache.set(key, iso);
      return iso;
    };

    for (const ev of displayStats?.events ?? []) {
      const createdAt =
        wallTimeForMinute(ev.minute, ev.extraMinute) ??
        stableFallback(`${ev.kind}:${ev.player}:${ev.minute}`);
      const minuteLabel = `${ev.minute}${ev.extraMinute ? `+${ev.extraMinute}` : ""}'`;
      const who = ev.player || (ev.side === "home" ? homeName : awayName);
      let tag: string;
      let text: string;
      let emphasis: MatchEventItem["emphasis"] = "plain";
      switch (ev.kind) {
        case "goal":
        case "penalty":
        case "owngoal": {
          tag =
            ev.kind === "penalty"
              ? "Goal, penalty"
              : ev.kind === "owngoal"
                ? "Own goal"
                : "Goal";
          emphasis = "goal";
          const score = scoreText(ev.result);
          text = `${who}${
            ev.kind === "goal" && ev.relatedPlayer ? `, assist ${ev.relatedPlayer}` : ""
          }${score ? `. ${score}` : ""}`;
          break;
        }
        case "yellowcard":
          tag = "Booking";
          text = `${who}${ev.info ? `, ${ev.info.toLowerCase()}` : ""}`;
          break;
        case "redcard":
          tag = "Red card";
          emphasis = "red";
          text = who;
          break;
        // substitutions and VAR checks stay on the Timeline tab; in the feed
        // they would drown the takes (a match brings ~10 subs in 20 minutes)
        default:
          continue;
      }
      out.push({ id: `ev:${ev.id}`, createdAt, minuteLabel, tag, text, emphasis });
    }

    // clock landmarks come from the room's OWN state machine, with real wall
    // timestamps (the provider label lags; golden rule 6 lives client-side)
    const goals = out
      .filter((e) => e.emphasis === "goal")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const scoreAt = (iso: string): string => {
      // newest goal before the instant whose text carries a parseable running
      // score - a provider row with result null must not reset the line to
      // 0-0 when an earlier goal knew the score (review finding)
      for (const g of [...goals].reverse()) {
        if (g.createdAt > iso) continue;
        const m = g.text.match(/(\d+), .* (\d+)$/);
        if (m) return `${homeName} ${m[1]}, ${awayName} ${m[2]}`;
      }
      return `${homeName} 0, ${awayName} 0`;
    };
    for (const ce of heardClockEvents) {
      if (ce.action === "start1h")
        out.push({
          id: "ck:start1h",
          createdAt: ce.server_ts,
          minuteLabel: "1'",
          tag: "Kick-off",
          text: `${homeName} v ${awayName}`,
          emphasis: "plain",
        });
      if (ce.action === "stop1h")
        out.push({
          id: "ck:stop1h",
          createdAt: ce.server_ts,
          minuteLabel: "HT",
          tag: "Half-time",
          text: scoreAt(ce.server_ts),
          emphasis: "plain",
        });
      if (ce.action === "stop2h")
        out.push({
          id: "ck:stop2h",
          createdAt: ce.server_ts,
          minuteLabel: "FT",
          tag: "Full time",
          text: scoreAt(ce.server_ts),
          emphasis: "plain",
        });
    }
    return out;
  }, [displayStats, heardClockEvents, isDiscussion, room.home, room.away, wallTimeForMinute]);

  // Rail display names: room names first (the zeros contract's placeholders
  // are the literal strings "Home"/"Away"), then the standings participant,
  // then the provider - so a linked discussion room (empty room names) still
  // labels its form/head-to-head rows (review findings).
  const railHomeName =
    room.home || matchHistory?.home?.name || displayStats?.home.name || "Home";
  const railAwayName =
    room.away || matchHistory?.away?.name || displayStats?.away.name || "Away";

  type TabId = "chat" | "stats" | "questions" | "callin" | "polls" | "facts";
  // Mobile room sections (Cloud Design): CHAT / STATS / CALL IN in a bottom
  // segmented bar, swipeable. The commentator swaps CALL IN (they're already
  // on air) for their QUESTIONS inbox.
  const tabIcon = (paths: React.ReactNode) => (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="h-[22px] w-[22px]"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths}
    </svg>
  );
  // An ended show drops the tools that only work live: sync and calling in
  // (founder 2026-09-23). The demo keeps them on show.
  const liveToolsHidden = roomState === "wrapped" && !room.demo;
  // the Call in tab goes when the show ends; a listener parked on it lands
  // back in the chat rather than on a blank panel
  useEffect(() => {
    if (liveToolsHidden && tab === "callin") setTab("chat");
  }, [liveToolsHidden, tab]);

  // mobile Polls badge — active poll, pregame predictor, or an open ratings
  // window (ratings now live in this tab too, founder 2026-08-05). Mirrors the
  // desktop pollsBadge.
  const mobilePollsBadge =
    (activePoll ? 1 : 0) +
    ((roomState === "halftime" || roomState === "postgame") &&
    ratingPlayers.length > 0
      ? 1
      : 0) +
    (roomState === "pregame" && audioLive ? 1 : 0);
  const mobileTabs: { id: TabId; label: string; badge: number; icon: React.ReactNode }[] = [
    {
      id: "chat",
      label: "Stands",
      badge: 0,
      icon: tabIcon(
        <path d="M21 11.5a8.5 8.5 0 01-8.5 8.5 8.4 8.4 0 01-3.6-.8L3 21l1.8-5.1A8.5 8.5 0 1121 11.5z" />,
      ),
    },
    {
      id: "polls" as const,
      label: "Polls",
      badge: mobilePollsBadge,
      icon: tabIcon(
        <>
          <line x1="4" y1="6" x2="15" y2="6" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="18" x2="10" y2="18" />
        </>,
      ),
    },
    ...(isRoomCommentator
      ? [
          {
            id: "questions" as const,
            label: "Host",
            badge: newQuestionCount,
            icon: tabIcon(
              <>
                <circle cx="12" cy="12" r="9" />
                <path d="M9.5 9.3a2.5 2.5 0 115 .4c0 1.6-2.5 2-2.5 3.5" />
                <line x1="12" y1="16.5" x2="12" y2="16.55" />
              </>,
            ),
          },
        ]
      : []),
    // Call In sits before Stats (founder 2026-08-05: swapped)
    ...(!isRoomCommentator && !liveToolsHidden
      ? [
          {
            id: "callin" as const,
            label: "Call in",
            badge: 0,
            icon: tabIcon(
              <>
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0014 0" />
                <line x1="12" y1="18" x2="12" y2="21" />
              </>,
            ),
          },
        ]
      : []),
    ...(showStats
      ? [
          {
            id: "stats" as const,
            label: "Numbers",
            badge: 0,
            icon: tabIcon(
              <>
                <line x1="6" y1="20" x2="6" y2="14" />
                <line x1="12" y1="20" x2="12" y2="8" />
                <line x1="18" y1="20" x2="18" y2="4" />
              </>,
            ),
          },
        ]
      : []),
    // Match Facts, host only, and only where a fixture exists to have facts
    // about (same gate as the desktop tab). A listener never sees this, so the
    // host bar goes to five items and the listener bar is unchanged.
    ...(isRoomCommentator && room.fixtureId > 0
      ? [
          {
            id: "facts" as const,
            label: "Facts",
            badge: 0,
            icon: tabIcon(
              <>
                <path d="M5 4.5A1.5 1.5 0 016.5 3H16l3 3v13.5A1.5 1.5 0 0117.5 21h-11A1.5 1.5 0 015 19.5z" />
                <line x1="8.5" y1="9" x2="15" y2="9" />
                <line x1="8.5" y1="13" x2="15" y2="13" />
                <line x1="8.5" y1="17" x2="12" y2="17" />
              </>,
            ),
          },
        ]
      : []),
  ];

  // horizontal swipe between mobile sections (|dx|>55 and clearly horizontal)
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const onPanelTouchStart = (e: React.TouchEvent) => {
    // dragging a horizontal control (the commentary/discussion slider) is NOT a
    // tab swipe — without this, moving the slider on Android flips you to the
    // next tab mid-drag (founder 2026-08-05)
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('input[type="range"], [data-noswipe]')) {
      swipeRef.current = null;
      return;
    }
    const t = e.touches[0];
    swipeRef.current = { x: t.clientX, y: t.clientY };
  };
  const onPanelTouchEnd = (e: React.TouchEvent) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const order = mobileTabs.map((m) => m.id);
      const i = Math.max(0, order.indexOf(tab));
      const next = dx < 0 ? Math.min(i + 1, order.length - 1) : Math.max(i - 1, 0);
      if (order[next] !== tab) setTab(order[next]);
    }
  };

  // The hosts have gone quiet on purpose: every host this listener can hear
  // is muted, or no host is publishing at all (Mic off is the other way to
  // take a break, review 2026-08-23). Only meaningful on a CONNECTED sync
  // listener; an idle or radio listener has an empty speaker list and must
  // not be told the host is on a break. Co-hosts count (identity = user id).
  const hostSpeakers = audio.speakers.filter((s) => room.hostIds.includes(s.identity));
  const hostsAllMuted =
    audio.listenStatus === "live" && hostSpeakers.every((s) => s.muted);

  const bar = isRoomCommentator ? (
    <CommentatorBar
      roomId={room.id}
      roster={<RosterPanel roomId={room.id} />}
      state={roomState}
      requests={talkRequests}
      onRequestHandled={handleRequestHandled}
      broadcastStart={broadcastStart}
      chatOpen={chatOpen}
      linksOpen={linksOpen}
      startDisabled={audio.micStatus !== "live"}
      alerts={
        roomState === "wrapped" ? null : (
          <HostAudioAlerts
            roomId={room.id}
            hostSilent={audio.hostSilent}
            onRestartMic={audio.restartMic}
            micLiveUnmuted={audio.micStatus === "live" && !audio.micMuted}
            recorderActive={RECORDING_STATES.has(roomState) && hlsUrl !== null}
          />
        )
      }
      clockControls={
        roomState === "wrapped" || isDiscussion ? null : (
          <ClockControls roomId={room.id} state={roomState} />
        )
      }
      recordingControls={
        RECORDING_STATES.has(roomState) && hlsUrl !== null ? (
          <RecordingControls
            roomId={room.id}
            pausedSince={recordingPausedSince}
            onState={(since, at) => {
              if (at && at > lastRecordingTsRef.current) lastRecordingTsRef.current = at;
              setRecordingPausedSince(since);
            }}
          />
        ) : null
      }
      micControls={
        roomState === "wrapped" ? null : (
          <MicControls
            micStatus={audio.micStatus}
            micMuted={audio.micMuted}
            micError={audio.micError}
            micNotice={audio.micNotice}
            selfDelay={audio.selfDelay}
            onStart={() => void audio.startMic()}
            onStop={() => void audio.stopMic()}
            onToggleMute={() => void audio.toggleMute()}
            onDelayChange={audio.setSelfDelay}
          />
        )
      }
      speakerChips={
        roomState === "wrapped" ? null : (
          <SpeakerChips
            speakers={audio.speakers}
            roomId={room.id}
            hostIds={room.hostIds}
            onEndCall={removeSpeaker}
          />
        )
      }
    />
  ) : (
    <ListenerBar
      commentator={room.hosts.map((h) => h.username).join(" & ")}
      home={room.home}
      away={room.away}
      discussion={isDiscussion}
      ended={roomState === "wrapped"}
      hideSync={liveToolsHidden}
      live={audioLive}
      listenStatus={audio.listenStatus}
      onStart={() => void audio.startListening()}
      onStop={() => void audio.stopListening()}
      // Suppressed during pregame + half-time (founder 2026-08-05): the host is
      // legitimately quiet then, so the silence detector would tell the whole
      // room the broadcast is broken when nothing is wrong. A genuine host
      // disconnect is caught separately and instantly (ParticipantDisconnected).
      techDifficulties={
        audio.techDifficulties &&
        audioLive &&
        roomState !== "pregame" &&
        roomState !== "halftime"
      }
      techSince={audio.techSince}
      // "back shortly" (founder 2026-08-22): only when the host paused the
      // recording AND muted; a pause on its own is invisible to listeners
      breakNotice={
        RECORDING_STATES.has(roomState) && recordingPausedSince !== null && hostsAllMuted
      }
      canPublish={viewer !== null && audio.canPublish}
      micStatus={audio.micStatus}
      micError={audio.micError}
      autoOnAir={autoOnAir}
      micMuted={audio.micMuted}
      onGoOnAir={() => void audio.startMic()}
      onLeaveAir={() => void leaveAir()}
      onToggleMute={() => void audio.toggleMute()}
      radioUrl={hlsUrl}
      radioActive={audio.radioActive}
      onRadioToggle={(next) => {
        if (next && hlsUrl) void audio.enableRadio(hlsUrl);
        else audio.disableRadio();
      }}
      syncRequested={audio.syncRequested}
      syncEffective={audio.syncEffective}
      syncSupported={audio.syncSupported}
      onSyncAdjust={audio.adjustSyncOffset}
      onOpenSync={() => setSyncSheetOpen(true)}
      volume={audio.volume}
      onVolumeChange={audio.setVolume}
      homeScore={liveHome}
      awayScore={liveAway}
      clock={clockText}
      speakers={audio.speakers}
    />
  );

  // wrapped + room commentator: the center becomes the downloads panel. Never
  // in a demo room: it has no recording, and its host needs to see the chat
  // exactly as visitors do
  const showDownloads = roomState === "wrapped" && isRoomCommentator && !room.demo;

  // manual chat refresh (founder 2026-06-29): re-pull complete threads from the
  // DB snapshot and merge — a fallback if a realtime message was missed.
  /** Pull fresh room state for the Refresh button. THROWS on failure so the
   *  button can say so — it used to swallow everything and return silently,
   *  which is why it looked like it did nothing (founder feedback 2026-08-05).
   *  Takes the snapshot's messages AND links, so "refresh" refreshes the stream
   *  rather than just new chat. */
  const refreshChat = async () => {
    const res = await fetch(`/api/rooms/${room.id}/snapshot`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`snapshot ${res.status}`);
    const s = (await res.json()) as {
      messages?: ChatMessage[];
      links?: Link[];
    };
    if (s.messages) {
      // replace, don't merge: a merge could never drop a message the server no
      // longer returns (hidden or deleted), so stale rows lingered forever
      setMessages(
        [...s.messages].sort((a, b) =>
          a.created_at.localeCompare(b.created_at),
        ),
      );
    }
    if (s.links) setLinks(s.links);
  };

  /** Author deletes their own message. Optimistic locally; the chat channel's
   *  "delete" event tombstones it for everyone else. */
  async function deleteOwnMessage(id: string): Promise<boolean> {
    const res = await fetch("/api/chat/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: id }),
    }).catch(() => null);
    if (!res?.ok) return false;
    setMessages((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              body: "[deleted]",
              deleted_at: new Date().toISOString(),
              link_url: null,
              link_title: null,
              link_image: null,
              link_domain: null,
            }
          : m,
      ),
    );
    return true;
  }

  const chatPanel = showDownloads ? (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <DownloadsPanel roomId={room.id} />
    </div>
  ) : (
    <LiveChat
      room={room}
      roomState={roomState}
      viewer={viewer}
      viewerFollowsCommentator={props.viewerFollowsCommentator}
      messages={messages}
      myVotes={props.myMessageVotes}
      links={links}
      myLinkVotes={props.myLinkVotes}
      linksOpen={linksOpen}
      onLinkSubmitted={appendLink}
      onRefresh={refreshChat}
      onDeleteMessage={deleteOwnMessage}
      watching={watching}
      conn={conn}
      onSent={appendMessage}
      sliderAgg={sliderAgg}
      mySliderValue={props.mySliderValue}
      predictionAgg={predictionAgg}
      myPrediction={props.myPrediction}
      activePoll={activePoll}
      myPollVote={props.myPollVote}
      broadcastStart={broadcastStart}
      chatOpen={chatOpen}
      onComposerFocus={setComposerFocused}
      matchEvents={matchEventItems}
    />
  );

  // ASK THE HOST - public since 2026-09-22 (was the host's private inbox).
  // One panel serves listeners (read + vote + ask) and hosts (+ mark answered).
  const canAskQuestions =
    !!viewer && INPUTS_OPEN.includes(roomState) && !room.demo;
  const askPanel = (
    <div className="px-3 pb-4">
      <AskGantryPanel
        questions={questions}
        myVotes={myQuestionVotes}
        onVote={voteQuestion}
        canVote={!!viewer && !room.demo}
        canAsk={canAskQuestions}
        askDisabledNote={
          room.demo
            ? null
            : roomState === "wrapped"
              ? "The show has wrapped - questions are closed."
              : !INPUTS_OPEN.includes(roomState)
                ? "Questions open when the broadcast starts."
                : "Sign in to ask the host."
        }
        onAsk={askQuestion}
        isHost={viewer?.isModerator ?? false}
        onSetStatus={setQuestionStatus}
        answeredMinute={minuteAt}
      />
    </div>
  );

  // Interactive widgets (founder 2026-07-02): desktop gets a dedicated Polls
  // tab so the widgets stop consuming permanent chat-column height; mobile
  // keeps predictor + poll in chat and gets ratings under STATS. Ratings open
  // at HALF-TIME (first half) and again POSTGAME (whole game, revisable).
  const ratingsWindow = roomState === "halftime" || roomState === "postgame";
  const predictorRelevant =
    audioLive && (roomState === "pregame" || predictionAgg.total > 0);
  const pollRelevant = !!activePoll || (audioLive && isRoomCommentator);
  const ratingsRelevant =
    (ratingsWindow || ratingsAgg.length > 0) && ratingPlayers.length > 0;
  const pollsBadge =
    (activePoll ? 1 : 0) +
    (ratingsWindow && ratingPlayers.length > 0 ? 1 : 0) +
    (roomState === "pregame" && audioLive ? 1 : 0);

  const ratingsWidget = ratingsRelevant ? (
    <PlayerRatings
      roomId={room.id}
      players={ratingPlayers}
      agg={ratingsAgg}
      myRatings={props.myRatings}
      open={ratingsWindow && !!viewer && !isRoomCommentator}
      hint={
        roomState === "halftime"
          ? "Rating the first half. Revise your scores at full time."
          : roomState === "postgame"
            ? "Rate the full 90."
            : undefined
      }
      homeName={room.home}
      awayName={room.away}
    />
  ) : null;

  // poll + predictor factored out so the desktop Polls tab and the mobile Polls
  // tab share exactly the same widgets (founder 2026-08-05: polls moved out of
  // the mobile chat stream into their own bottom-bar tab)
  const pollBlock = pollRelevant ? (
    <div>
      {activePoll && (
        <PollWidget
          poll={activePoll}
          myVote={props.myPollVote}
          canVote={!!viewer && !isRoomCommentator}
          demo={room.demo}
          isCommentator={isRoomCommentator}
        />
      )}
      {audioLive && isRoomCommentator && <PollComposer roomId={room.id} />}
    </div>
  ) : null;
  const predictorBlock = predictorRelevant ? (
    <ScorePredictor
      roomId={room.id}
      myValue={props.myPrediction}
      agg={predictionAgg}
      open={roomState === "pregame" && !!viewer && !isRoomCommentator}
      homeName={room.home}
      awayName={room.away}
    />
  ) : null;
  // commentary<->discussion slider: moved out of the chat footer into the Polls
  // tab and PINNED at the top of it (founder 2026-08-05). data-noswipe stops a
  // drag on it from being read as a mobile tab swipe.
  const sliderBlock = audioLive ? (
    <div
      data-noswipe
      className="shrink-0 border-b border-line px-3 py-2.5"
    >
      {isRoomCommentator ? (
        <AggregateMeter agg={sliderAgg} />
      ) : (
        <PreferenceSlider
          roomId={room.id}
          myValue={props.mySliderValue}
          agg={sliderAgg}
          enabled={!!viewer}
        />
      )}
    </div>
  ) : null;
  // Polls tab body — shared by desktop + mobile (ratings included on both since
  // 2026-08-05). The slider is pinned above the scrolling widget list.
  const pollsBody = (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
      {pollBlock}
      {predictorBlock}
      {ratingsWidget}
      {!pollRelevant && !predictorRelevant && !ratingsRelevant && (
        <p className="px-1 py-6 text-center text-sm text-secondary">
          Nothing to vote on right now. Polls and player ratings appear here
          when the host opens them.
        </p>
      )}
    </div>
  );
  const pollsPanel = (
    <div className="flex min-h-0 flex-1 flex-col">
      {sliderBlock}
      {pollsBody}
    </div>
  );
  const mobilePollsPanel = pollsPanel;

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden">
      {/* MANDATORY listen gate — every listener, every browser. Browsers block
          audio that starts without a tap, and listening is the whole product, so
          there is no dismiss: the only way in is to tap (founder 2026-08-05). */}
      {showAudioGate && (
        <div className="absolute inset-0 z-[70] flex items-center justify-center bg-canvas/90 p-6">
          <div className="w-full max-w-sm border-2 border-primary bg-canvas p-7 text-center">
            <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-fill text-on-red">
              <svg aria-hidden="true" viewBox="0 0 16 16" className="ml-1 h-7 w-7 fill-current">
                <path d="M4 2.5v11l9-5.5-9-5.5z" />
              </svg>
            </span>
            {/* No "is on air" claim: the gate also shows in pregame, where the
                host may not have started talking yet — listeners tapped, heard
                silence and assumed it was broken (review 2026-08-05). */}
            <p className="display text-[26px] leading-tight">
              Listen to{" "}
              {room.hosts.map((h) => h.username).join(" & ") ||
                room.commentatorUsername}
            </p>
            <p className="mt-2 text-sm leading-relaxed text-secondary">
              {audio.listenStatus === "error"
                ? isBrave
                  ? "Brave is blocking the live audio connection. Tap the orange lion in the address bar, turn Shields down for this site, then try again. Or open this page in Chrome."
                  : gateFails >= 2
                    ? "Still not connecting. Your browser may be blocking live audio. Chrome usually works."
                    : "That didn't connect. Tap to try again."
                : audio.listenStatus === "connecting"
                  ? "Still connecting. If this doesn't start in a few seconds it will say why."
                  : roomState === "pregame"
                    ? "Your browser needs one tap before it can play audio. Tap below and you'll hear the show the moment it starts."
                    : "Your browser needs one tap before it can play audio. Tap below to hear the live commentary."}
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => void audio.startListening()}
              disabled={audio.listenStatus === "connecting"}
              className="btn-grad-red mt-5 flex h-14 w-full items-center justify-center gap-2 text-base font-bold disabled:opacity-70"
            >
              <span aria-hidden="true">▶</span>
              {audio.listenStatus === "connecting"
                ? "Connecting…"
                : audio.listenStatus === "error"
                  ? "Try again"
                  : "Tap to listen"}
            </button>
            {/* after a single genuine failure or drop: never strand someone
                whose network can't do WebRTC without chat/stats/radio */}
            {gateFails >= 1 && (
              <button
                type="button"
                onClick={() => setGateOverridden(true)}
                className="mt-3 font-mono text-xs tracking-wide text-secondary underline hover:text-primary"
              >
                Audio won&apos;t start - continue without it
              </button>
            )}
          </div>
        </div>
      )}
      {/* detached LiveKit audio elements live here */}
      <div ref={audio.setAudioContainer} className="hidden" aria-hidden="true" />
      <HowThisWorks open={helpOpen} onClose={() => setHelpOpen(false)} />
      {/* short-term in-room bug reporter (testing/pre-launch) */}
      <BugReporter roomId={room.id} roomState={roomState} />

      {/* DESKTOP header (ESPN-format Programme room, founder 2026-09-22):
          masthead strip + scoreboard + the transport strip. The clock string
          is derived client-side upstream (golden rule 6); scorers come from
          the corrected stats payload. Mobile keeps MatchHeader + its own
          transport untouched below. */}
      <div className="hidden shrink-0 lg:block">
        <RoomMasthead
          leaveHref="/matches"
          onAir={audioLive}
          listeners={isRoomCommentator ? (watching ?? undefined) : undefined}
          themeToggle={<ThemeToggle />}
          share={<ShareButton />}
          help={
            isRoomCommentator ? undefined : (
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="border-b border-red font-mono text-[13px] text-primary hover:text-red"
              >
                How this works
              </button>
            )
          }
          userMenu={
            viewer ? (
              <UserMenu
                username={viewer.username}
                avatarUrl={viewer.avatarUrl}
                admin={viewer.role === "admin"}
              />
            ) : (
              <NextLink
                href={signinHref}
                className="font-mono text-[13px] text-primary hover:text-red"
              >
                Sign in
              </NextLink>
            )
          }
        />
        {/* minimal scoreboard (founder 2026-09-22): names + score, scorers live
            in the stream; the clock line is back under the score (founder
            2026-10-21), since the desktop dock has no clock */}
        <Scoreboard
          home={room.home}
          away={room.away}
          homeScore={liveHome}
          awayScore={liveAway}
          discussion={isDiscussion}
          title={room.title}
          clock={clockText}
          stateLabel={
            heardState === "waiting"
              ? "Doors are open"
              : heardState === "pregame"
                ? "Kick-off soon"
                : heardState === "halftime"
                  ? "Half-time"
                  : heardState === "postgame" || heardState === "wrapped"
                    ? "Full-time"
                    : undefined
          }
        />
      </div>

      <div className="lg:hidden">
      <MatchHeader
        home={room.home}
        away={room.away}
        homeScore={liveHome}
        awayScore={liveAway}
        state={heardState}
        clock={clockText}
        listeners={
          // host-only (founder 2026-09-12): the live audience size is the
          // host's number, not a public one
          isRoomCommentator ? (watching ?? undefined) : undefined
        }
        competition={room.competition || undefined}
        showOnMobile={isRoomCommentator}
        discussion={isDiscussion}
        title={room.title}
        live={audioLive}
        themeToggle={<ThemeToggle />}
        share={<ShareButton />}
        help={
          isRoomCommentator ? undefined : (
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="flex h-9 shrink-0 items-center gap-1.5 bg-red-fill px-3 text-xs font-bold text-on-red transition-opacity hover:opacity-90"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M9.5 9.3a2.5 2.5 0 115 .4c0 1.6-2.5 2-2.5 3.5" />
                <line x1="12" y1="16.5" x2="12" y2="16.55" />
              </svg>
              How This Works
            </button>
          )
        }
        userMenu={
          viewer ? (
            <UserMenu
              username={viewer.username}
              avatarUrl={viewer.avatarUrl}
              admin={viewer.role === "admin"}
            />
          ) : (
            <NextLink
              href={signinHref}
              className="flex h-11 items-center rounded-lg px-3 text-sm font-semibold hover:bg-raised"
            >
              Sign in
            </NextLink>
          )
        }
      />
      </div>

      {/* mobile: the sync transport sits at the very top (the desktop header
          above is lg-only). The listener transport paints its own surface; the
          commentator bar keeps the plain strip. */}
      <div
        className={`lg:hidden shrink-0 ${isRoomCommentator ? "border-b border-line bg-canvas" : ""}`}
      >
        {bar}
      </div>

      <div
        onTouchStart={onPanelTouchStart}
        onTouchEnd={onPanelTouchEnd}
        className={`flex min-h-0 flex-1 flex-col ${
          showStats
            ? // stats column 30% wider (founder 2026-10-21: the stats were
              // cramped); chat, the 1fr middle, gives up the space
              "lg:grid lg:w-full lg:grid-cols-[minmax(299px,390px)_minmax(0,1fr)_minmax(350px,425px)]"
            : "lg:grid lg:w-full lg:grid-cols-[minmax(0,1fr)_minmax(350px,425px)]"
        }`}
      >
        {showStats && (
        <aside
          aria-label="Stats"
          className={`${tab === "stats" ? "block" : "hidden"} min-h-0 overflow-y-auto overscroll-contain lg:order-1 lg:block lg:border-r lg:border-line`}
        >
          {/* MOBILE keeps the full tabbed StatsPanel untouched; the bulletin
              card rides above it so phones see the push too */}
          <div className="lg:hidden">
            {bulletin && (
              <div className="px-3 pt-3">
                <BulletinCard
                  bulletin={bulletin}
                  minuteLabel={minuteAt(bulletin.createdAt)}
                />
              </div>
            )}
            <StatsPanel
              data={displayStats}
              radio={audio.radioActive}
              isRoomCommentator={isRoomCommentator}
              roomId={room.id}
              overrides={statOverrides}
              onSaveOverrides={saveStatOverrides}
              rawLineups={matchStats?.lineups}
              pushedTab={pushedStatsTab}
              pushNonce={statsPushNonce}
              onPushTab={pushStatsTab}
              expanded
              outage={statsOutage}
              history={matchHistory}
              historyLoading={historyLoading}
              comingSoon={room.comingSoon}
              fotmob={fotmobLinks}
              defaultTab={
                room.demo
                  ? "stats"
                  : roomState === "waiting" || roomState === "pregame"
                    ? "info"
                    : "stats"
              }
              demo={room.demo}
            />
            {/* player ratings moved to the mobile Polls tab (founder 2026-08-05);
                STATS no longer carries them on mobile */}
          </div>

          {/* DESKTOP stats rail (founder 2026-09-22, ESPN format): printed
              number grids + table + form + head-to-head; the club-coloured
              bar panel survives inside "The full numbers" so no depth is
              lost. Every module renders only when its data exists. */}
          <div className="hidden px-4 py-4 lg:block">
            {/* the bulletin is host content, not provider data - it renders
                even when the fixture has no Sportmonks link */}
            {room.comingSoon && (
              <BulletinCard
                bulletin={bulletin}
                minuteLabel={bulletin ? minuteAt(bulletin.createdAt) : null}
              />
            )}
            {room.comingSoon ? (
              <p className="mt-4 text-[14px] leading-[1.6] text-secondary italic">
                Information coming soon for this match.
              </p>
            ) : (
              <>
                {/* a live outage must be visible on the rail itself, not only
                    inside the collapsed full panel (review finding) */}
                {statsOutage && (
                  <p className="mb-2 font-mono text-[12px] tracking-[0.06em] text-red">
                    Live numbers interrupted - showing the last good set.
                  </p>
                )}
                <MatchStatsBlocks
                  stats={displayStats?.stats ?? []}
                  xg={
                    displayStats?.deep
                      ? {
                          home: displayStats.deep.xg.home,
                          away: displayStats.deep.xg.away,
                        }
                      : null
                  }
                  homeName={railHomeName}
                  awayName={railAwayName}
                />
                <MomentumStrip
                  momentum={displayStats?.deep?.momentum}
                  colors={lineupDiscColors(railHomeName, railAwayName)}
                />
                <BulletinCard
                  bulletin={bulletin}
                  minuteLabel={bulletin ? minuteAt(bulletin.createdAt) : null}
                />
                <details className="group mt-4 border-y border-line py-2">
                  <summary className="cursor-pointer list-none font-mono text-[13px] tracking-[0.08em] text-secondary hover:text-red">
                    <span className="group-open:hidden">The full numbers ▸</span>
                    <span className="hidden group-open:inline">The full numbers ▾</span>
                  </summary>
                  <div className="mt-2">
                    <StatsPanel
                      data={displayStats}
                      radio={audio.radioActive}
                      isRoomCommentator={isRoomCommentator}
                      roomId={room.id}
                      overrides={statOverrides}
                      onSaveOverrides={saveStatOverrides}
                      rawLineups={matchStats?.lineups}
                      pushedTab={pushedStatsTab}
                      pushNonce={statsPushNonce}
                      onPushTab={pushStatsTab}
                      expanded
                      outage={statsOutage}
                      history={matchHistory}
                      historyLoading={historyLoading}
                      comingSoon={room.comingSoon}
                      fotmob={fotmobLinks}
                      defaultTab="stats"
                      demo={room.demo}
                    />
                  </div>
                </details>
                <MiniTable
                  table={matchHistory?.table ?? []}
                  homeTeamId={matchHistory?.home?.teamId ?? null}
                  awayTeamId={matchHistory?.away?.teamId ?? null}
                  competition={room.competition || "League"}
                  roundLabel={null}
                />
                <FormLastFive
                  rows={
                    matchHistory?.home || matchHistory?.away
                      ? [
                          {
                            team: railHomeName,
                            form: matchHistory?.home?.form ?? [],
                          },
                          {
                            team: railAwayName,
                            form: matchHistory?.away?.form ?? [],
                          },
                        ]
                      : []
                  }
                />
                <HeadToHead
                  h2h={matchHistory?.h2h ?? null}
                  homeName={railHomeName}
                  awayName={railAwayName}
                />
              </>
            )}
          </div>
        </aside>
        )}

        <section
          aria-label="Chat"
          className={`${tab === "chat" || tab === "questions" || tab === "facts" ? "flex" : "hidden"} min-h-0 flex-1 flex-col lg:order-2 lg:flex`}
        >
          {/* rooms with no stats rail (unlinked discussion) still need a
              bulletin surface, or the host pushes into the void (review
              finding): pin the card above the stream on both breakpoints */}
          {!showStats && bulletin && (
            <div className="shrink-0 px-3 pb-2">
              <BulletinCard
                bulletin={bulletin}
                minuteLabel={minuteAt(bulletin.createdAt)}
              />
            </div>
          )}
          <div className="hidden border-b border-line bg-canvas lg:flex">
            {[
              { id: "chat" as const, label: "From the stands", badge: 0 },
              { id: "polls" as const, label: "The polls", badge: pollsBadge },
              // public since 2026-09-22; the unread badge stays a host signal
              {
                id: "questions" as const,
                label: "Ask the host",
                badge: isRoomCommentator ? newQuestionCount : 0,
              },
              // Host-only talking points from the Sportmonks add-on. Gated on a
              // real fixture the same way the stats aside is: with none, this
              // could only ever say "no facts yet", about a kickoff the room
              // does not have.
              ...(isRoomCommentator && room.fixtureId > 0
                ? [{ id: "facts" as const, label: "Match Facts", badge: 0 }]
                : []),
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setCenterTab(t.id)}
                aria-current={centerTab === t.id ? "page" : undefined}
                className={`display relative h-12 px-4 text-[19px] ${
                  centerTab === t.id
                    ? "border-b-[3px] border-red text-primary"
                    : "text-secondary hover:text-primary"
                }`}
              >
                {t.label}
                {t.badge > 0 && (
                  <span className="absolute top-0.5 right-0 flex h-4 min-w-[1rem] animate-fcpulse items-center justify-center rounded-full bg-red-fill px-1 font-mono text-[9px] font-bold text-on-red tabular-nums">
                    {t.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
          {/* mobile: driven by the tab bar; desktop: by centerTab */}
          {/* one display class only: `hidden` and `flex` are both single-class
              utilities, so emitting both and hoping for the right winner is a
              coin flip on stylesheet order */}
          <div
            className={`min-h-0 flex-1 ${
              tab === "facts"
                ? "hidden"
                : tab === "questions"
                  ? "overflow-y-auto"
                  : "flex flex-col"
            } lg:hidden`}
          >
            {tab === "questions" ? askPanel : chatPanel}
          </div>
          <div
            className={`hidden min-h-0 flex-1 ${centerTab === "questions" ? "overflow-y-auto" : ""} ${
              centerTab === "facts" ? "lg:hidden" : "lg:flex"
            } lg:flex-col`}
          >
            {centerTab === "questions"
              ? askPanel
              : centerTab === "polls"
                ? pollsPanel
                : chatPanel}
          </div>
          {/* ONE instance, serving both breakpoints: mobile shows it on the
              Facts tab, desktop on the Facts column tab. Mounted once and
              hidden rather than swapped in and out, so the "load on first open"
              deferral holds and switching tabs never costs another metered
              fetch. Two instances would double every call. */}
          {isRoomCommentator && room.fixtureId > 0 && (
            <div
              className={`${tab === "facts" ? "flex" : "hidden"} min-h-0 flex-1 flex-col ${
                centerTab === "facts" ? "lg:flex" : "lg:hidden"
              }`}
            >
              <MatchFactsPanel
                fixtureId={room.fixtureId}
                active={tab === "facts" || centerTab === "facts"}
              />
            </div>
          )}
        </section>

        {/* POLLS (mobile only): poll + score predictor, moved out of the chat
            stream (founder 2026-08-05). Desktop shows these in the chat column's
            Polls tab; player ratings stay under STATS on mobile. */}
        <section
          aria-label="Polls"
          className={`${tab === "polls" ? "flex" : "hidden"} min-h-0 flex-1 flex-col lg:hidden`}
        >
          {mobilePollsPanel}
        </section>

        {/* CALL IN (mobile listeners only — the commentator is already on air;
            desktop keeps request-to-talk inline in chat). Gone once the show
            has ended, except in the demo. */}
        {!isRoomCommentator && !liveToolsHidden && (
          <section
            aria-label="Call in"
            className={`${tab === "callin" ? "block" : "hidden"} min-h-0 flex-1 overflow-y-auto overscroll-contain lg:hidden`}
          >
            <div className="mx-auto max-w-md px-5 py-8">
              <div className="mb-6 text-center">
                <span className="mx-auto mb-3.5 flex h-16 w-16 items-center justify-center rounded-full border border-red/40 bg-red/10 text-red">
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="h-[30px] w-[30px]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="9" y="3" width="6" height="11" rx="3" />
                    <path d="M5 11a7 7 0 0014 0" />
                    <line x1="12" y1="18" x2="12" y2="21" />
                  </svg>
                </span>
                <h2 className="display mb-2 text-[26px] leading-none">
                  Call the host
                </h2>
                <p className="mx-auto max-w-[280px] text-[13.5px] leading-normal text-secondary">
                  Request the mic and {room.commentatorUsername} brings you on
                  air. Leave any time with one tap.
                </p>
              </div>

              {onAirElsewhere && audio.micStatus !== "live" ? (
                <div className="rounded-xl border border-line bg-raised p-5 text-center">
                  <p className="text-sm font-semibold">
                    You&apos;re on air on another device
                  </p>
                  <p className="mt-1.5 text-[13px] text-secondary">
                    Only one device can be on air at a time. Use the device
                    you&apos;re speaking on, or leave the air there first.
                  </p>
                </div>
              ) : audio.micStatus === "live" ? (
                /* ON AIR — the caller's own unmistakable live state, with the
                   control that ends the call. Previously the only Leave Air
                   lived in the top transport, so a caller had no obvious way
                   off the air from this screen (founder 2026-08-05). */
                <div className="border-2 border-red bg-red/10 p-6 text-center">
                  <span className="mx-auto mb-3.5 flex h-16 w-16 items-center justify-center rounded-full bg-red-fill text-on-red">
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="h-[30px] w-[30px]"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.9}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="9" y="3" width="6" height="11" rx="3" />
                      <path d="M5 11a7 7 0 0014 0" />
                      <line x1="12" y1="18" x2="12" y2="21" />
                    </svg>
                  </span>
                  <p className="display flex items-center justify-center gap-2 text-[30px] leading-none text-red">
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 animate-live-pulse rounded-full bg-red-fill"
                    />
                    YOU ARE LIVE
                  </p>
                  <p className="mt-2.5 text-[13.5px] text-secondary">
                    {audio.micMuted
                      ? "You're muted - the room can't hear you."
                      : "The room can hear you. Talk to the host."}
                  </p>
                  <button
                    type="button"
                    onClick={() => void leaveAir()}
                    className="mt-5 h-14 w-full bg-red-fill text-base font-bold text-on-red"
                  >
                    Leave the air
                  </button>
                  <button
                    type="button"
                    onClick={() => void audio.toggleMute()}
                    className={`mt-2.5 h-11 w-full rounded-lg border text-sm font-bold ${
                      audio.micMuted
                        ? "border-red text-red"
                        : "border-line text-secondary hover:text-primary"
                    }`}
                  >
                    {audio.micMuted ? "Unmute" : "Mute myself"}
                  </button>
                </div>
              ) : !viewer ? (
                <div className="rounded-xl border-[0.75px] border-line bg-raised p-4 text-center">
                  <p className="text-sm text-secondary">
                    Sign in to request the mic and join the show.
                  </p>
                  <a
                    href={signinHref}
                    className="mt-3 inline-flex h-11 items-center bg-red-fill px-5 text-sm font-semibold text-on-red"
                  >
                    Sign in
                  </a>
                </div>
              ) : queuePosition != null ? (
                <div className="border-2 border-red/40 bg-canvas p-5 text-center">
                  <p className="mb-2 font-mono text-[9.5px] tracking-[0.12em] text-red uppercase">
                    You&apos;re in the queue
                  </p>
                  <p className="display text-[44px] leading-none tabular-nums">
                    #{queuePosition}
                  </p>
                  <p className="mt-2 text-[12.5px] text-secondary">
                    Keep listening. {room.commentatorUsername} brings you on
                    between plays.
                  </p>
                  <button
                    type="button"
                    onClick={() => void leaveQueue()}
                    disabled={leavingQueue}
                    className="mt-3.5 inline-block border border-line px-4 py-2 text-[12.5px] font-bold text-secondary transition-colors hover:border-red/50 hover:text-red disabled:opacity-60"
                  >
                    {leavingQueue ? "Leaving…" : "Leave queue"}
                  </button>
                </div>
              ) : (
                <InteractionButtons
                  roomId={room.id}
                  consentGiven={props.talkConsentGiven}
                  hasPendingTalk={props.hasPendingTalk}
                  resolvedSignal={talkResolvedSignal}
                  queuePosition={queuePosition}
                  primeMic={audio.primeMicPermission}
                />
              )}

              <p className="mt-7 mb-2.5 font-mono text-[10px] tracking-[0.1em] text-secondary uppercase">
                On air now
              </p>
              <div className="space-y-2">
                {room.hosts.map((h) => (
                  <div
                    key={h.username}
                    className="flex items-center gap-2.5 rounded-xl border border-line bg-raised px-3 py-2.5"
                  >
                    <Avatar src={h.avatarUrl} name={h.username} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-[13px] font-extrabold">
                        <span className="truncate">{h.username}</span>
                        <span className="shrink-0 border border-red/50 px-1 py-0.5 font-mono text-[8px] tracking-[0.1em] text-red uppercase">
                          Host
                        </span>
                      </p>
                      <p className="font-mono text-[9px] text-secondary">
                        {audioLive
                          ? "speaking"
                          : roomState === "wrapped"
                            ? "show has ended"
                            : "show hasn't started"}
                      </p>
                    </div>
                  </div>
                ))}
                {audio.speakers
                  .filter((s) => !s.isCommentator && s.name !== "you")
                  .map((s) => (
                    <div
                      key={s.identity}
                      className="flex items-center gap-2.5 rounded-xl border border-line bg-raised px-3 py-2.5"
                    >
                      <Avatar name={s.name} size={34} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-bold">{s.name}</p>
                        <p className="font-mono text-[9px] text-secondary">on air</p>
                      </div>
                    </div>
                  ))}
              </div>

              {/* public questions on mobile live here with the other host
                  interactions (founder 2026-09-22); the phone keeps its
                  structure, the list just joins the Call in tab */}
              <div className="mt-8">
                <h3 className="display border-b-[3px] border-double border-primary pb-2 text-[18px]">
                  Ask the host
                </h3>
                {askPanel}
              </div>
            </div>
          </section>
        )}

        {/* INFO RAIL (desktop only): call-in / line-ups / game information for
            listeners; hosts flip it to the production desk (founder
            2026-09-22). Mobile keeps its tabs - this aside never shows there. */}
        <aside
          aria-label="Match information"
          className="hidden min-h-0 overflow-y-auto overscroll-contain border-l border-line px-4 py-4 lg:order-3 lg:block"
        >
          {isRoomCommentator && (
            <div className="mb-4 flex justify-center gap-0">
              {(
                [
                  { desk: false, label: "In the stands" },
                  { desk: true, label: "The production desk" },
                ] as const
              ).map((v) => (
                <button
                  key={v.label}
                  type="button"
                  onClick={() => setDeskView(v.desk)}
                  aria-pressed={deskView === v.desk}
                  className={`border-[1.5px] border-primary px-4 py-2 font-mono text-[13.5px] tracking-[0.08em] whitespace-nowrap ${
                    deskView === v.desk
                      ? "bg-inverted text-inverted-fg"
                      : "bg-transparent text-primary hover:text-red"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          )}

          {isRoomCommentator && deskView ? (
            <ProductionDesk
              roomId={room.id}
              broadcastControls={null}
              micControls={null}
              callerQueue={null}
              pollStatus={
                activePoll
                  ? `Poll: ${activePoll.status === "open" ? "live" : "closed"} - ${activePoll.total} ${
                      activePoll.total === 1 ? "vote" : "votes"
                    }`
                  : null
              }
              onPushBulletin={pushBulletin}
              lastBulletin={bulletin}
              rsvpCount={null}
              characters={
                props.charactersAvailable
                  ? { on: charactersOn, onToggle: toggleCharacters }
                  : null
              }
            />
          ) : (
            <div className="space-y-7">
              {!isRoomCommentator && !liveToolsHidden && (
                <div className="border-2 border-primary p-4">
                  <h3 className="display text-[19px]">Call the host</h3>
                  <p className="mt-2 text-[14.5px] leading-[1.55] text-secondary">
                    Request the mic and the host brings you on air. Leave any
                    time with one tap.
                  </p>
                  <div className="mt-3">
                    {onAirElsewhere && audio.micStatus !== "live" ? (
                      <p className="text-[13px] text-secondary italic">
                        You&apos;re on air on another device.
                      </p>
                    ) : audio.micStatus === "live" ? (
                      <div className="border-2 border-red p-3 text-center">
                        <p className="display flex items-center justify-center gap-2 text-[20px] leading-none text-red">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 animate-live-pulse rounded-full bg-red-fill"
                          />
                          YOU ARE LIVE
                        </p>
                        <button
                          type="button"
                          onClick={() => void leaveAir()}
                          className="mt-3 h-11 w-full bg-red-fill text-sm font-bold text-on-red"
                        >
                          Leave the air
                        </button>
                      </div>
                    ) : !viewer ? (
                      <a
                        href={signinHref}
                        className="inline-flex h-10 items-center bg-red-fill px-4 text-sm font-semibold text-on-red"
                      >
                        Sign in to call in
                      </a>
                    ) : queuePosition != null ? (
                      <div className="text-center">
                        <p className="display text-[30px] leading-none tabular-nums">
                          #{queuePosition}
                        </p>
                        <p className="mt-1 text-[12.5px] text-secondary">
                          You&apos;re in the queue. Keep listening.
                        </p>
                        <button
                          type="button"
                          onClick={() => void leaveQueue()}
                          disabled={leavingQueue}
                          className="mt-2 border border-line px-3 py-1.5 text-[12.5px] font-bold text-secondary hover:border-red/50 hover:text-red disabled:opacity-60"
                        >
                          {leavingQueue ? "Leaving…" : "Leave queue"}
                        </button>
                      </div>
                    ) : (
                      <InteractionButtons
                        roomId={room.id}
                        consentGiven={props.talkConsentGiven}
                        hasPendingTalk={props.hasPendingTalk}
                        resolvedSignal={talkResolvedSignal}
                        queuePosition={queuePosition}
                        primeMic={audio.primeMicPermission}
                      />
                    )}
                  </div>
                </div>
              )}

              {showStats && (displayStats?.lineups.home || displayStats?.lineups.away) && (
                <div>
                  <h3 className="display border-b-[3px] border-double border-primary pb-2 text-[18px]">
                    {displayStats.lineupsPredicted ? "Predicted line-ups" : "Line-ups"}
                  </h3>
                  {displayStats.lineupsPredicted && <PredictedLineupsNote />}
                  <div className="mt-3">
                    <PitchLineup
                      home={displayStats?.lineups.home ?? null}
                      away={displayStats?.lineups.away ?? null}
                      fotmob={fotmobLinks}
                    />
                  </div>
                  <p className="mt-2 text-[13px] text-tertiary italic">
                    Team news pushed by the host lands here and in the stats.
                  </p>
                </div>
              )}

              {!isDiscussion && (
                <GameInfoPanel
                  competition={room.competition || null}
                  venue={
                    displayStats?.info?.venue
                      ? {
                          name: displayStats.info.venue.name,
                          city: displayStats.info.venue.city,
                        }
                      : null
                  }
                  kickoffLabel={`${new Date(room.scheduledKickoff).toLocaleString("en-GB", {
                    weekday: "short",
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: "Europe/London",
                  })} UK`}
                  referees={displayStats?.info?.referees ?? []}
                  attendance={displayStats?.info?.attendance ?? null}
                  hostLine={`@${room.hosts.map((h) => h.username).join(" & @")} - ${
                    room.hosts.length > 1
                      ? "real supporters, never pundits"
                      : "a real supporter, never a pundit"
                  }`}
                />
              )}
            </div>
          )}
        </aside>
      </div>

      {/* mobile: bottom segmented bar (Cloud Design) — CHAT / STATS / CALL IN */}
      <nav
        aria-label="Room sections"
        /* z-65 floats the bar ABOVE the FAQ overlay (z-60) so it stays usable
           there, while the mandatory listen gate (z-70) still covers it */
        className={`${composerFocused ? "hidden" : "flex"} relative z-[65] flex-none items-stretch border-t border-primary bg-canvas px-2 pt-2 lg:hidden`}
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        {!isRoomCommentator && (
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            aria-label="How this works"
            className="relative flex flex-1 flex-col items-center gap-1 py-1 text-red transition-colors"
          >
            {tabIcon(
              <>
                <circle cx="12" cy="12" r="9" />
                <path d="M9.5 9.3a2.5 2.5 0 115 .4c0 1.6-2.5 2-2.5 3.5" />
                <line x1="12" y1="16.5" x2="12" y2="16.55" />
              </>,
            )}
            <span className="font-mono text-[9px] tracking-[0.06em] uppercase">
              FAQ
            </span>
          </button>
        )}
        {mobileTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setHelpOpen(false); // the bar floats over the FAQ; tapping a tab leaves it
            }}
            aria-current={tab === t.id ? "page" : undefined}
            className={`relative flex flex-1 flex-col items-center gap-1 py-1 transition-colors ${
              tab === t.id ? "text-primary" : "text-red"
            }`}
          >
            {t.icon}
            <span className="font-mono text-[9px] tracking-[0.06em] uppercase">
              {t.label}
            </span>
            {t.badge > 0 && (
              <span className="absolute top-0 right-[22%] flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-red-fill px-1 font-mono text-[9px] font-bold text-on-red tabular-nums">
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* desktop: the transport dock is BACK at the base of the h-dvh column
          (founder 2026-09-22 feedback), now on the deep red ground - the
          on-red-scope remaps every token inside, so the listener transport,
          the commentator strip and all their controls restyle themselves */}
      <div className="on-red-scope hidden flex-none border-t-[3px] border-t-primary lg:block">
        {bar}
      </div>

      {!isRoomCommentator && (
        <SyncSheet
          open={syncSheetOpen}
          onClose={() => setSyncSheetOpen(false)}
          clockEvents={clockEvents}
          requested={audio.syncRequested}
          effective={audio.syncEffective}
          available={audio.syncAvailable}
          onApply={audio.setSyncOffset}
          onAdjust={audio.adjustSyncOffset}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ chat */

function VoteArrows({
  up,
  down,
  myVote,
  disabled,
  onVote,
}: {
  up: number;
  down: number;
  myVote: 1 | -1 | undefined;
  disabled: boolean;
  onVote: (v: 1 | -1 | 0) => void;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2 py-1 leading-none text-secondary">
      <button
        type="button"
        aria-label="Upvote"
        aria-pressed={myVote === 1}
        disabled={disabled}
        onClick={() => onVote(myVote === 1 ? 0 : 1)}
        className={`flex h-4 w-6 items-center justify-center hover:text-green ${myVote === 1 ? "text-green" : ""}`}
      >
        <svg aria-hidden="true" viewBox="0 0 12 8" className="h-2 w-3 fill-current"><path d="M6 0l6 8H0z" /></svg>
      </button>
      <span className="text-[11px] font-semibold tabular-nums">{up - down}</span>
      <button
        type="button"
        aria-label="Downvote"
        aria-pressed={myVote === -1}
        disabled={disabled}
        onClick={() => onVote(myVote === -1 ? 0 : -1)}
        className={`flex h-4 w-6 items-center justify-center hover:text-red ${myVote === -1 ? "text-red" : ""}`}
      >
        <svg aria-hidden="true" viewBox="0 0 12 8" className="h-2 w-3 fill-current"><path d="M6 8L0 0h12z" /></svg>
      </button>
    </span>
  );
}

/** A match event inside the stream (founder 2026-09-22): Anton minute, a
 *  small-caps tag, then the line. Goals get the red edge on raised paper;
 *  everything else stays quiet so the takes keep the stage. */
function EventRow({ ev }: { ev: MatchEventItem }) {
  const goal = ev.emphasis === "goal";
  return (
    <li
      className={`flex items-baseline gap-3 border-b border-line ${
        goal ? "border-l-[3px] border-l-red bg-inset py-2.5 pr-2 pl-3.5" : "px-0.5 py-2.5 opacity-85"
      }`}
    >
      <span className="display min-w-[38px] shrink-0 text-right text-[17px]">
        {ev.minuteLabel}
      </span>
      <span className="text-[16px] leading-[1.5]">
        <span
          className={`font-mono font-semibold tracking-[0.06em] ${
            goal || ev.emphasis === "red" ? "text-red" : "text-tertiary"
          }`}
        >
          {ev.tag}
        </span>{" "}
        - {ev.text}
      </span>
    </li>
  );
}

/** Compact relative time for chat message stamps (e.g. "now", "2m", "3h"). */
function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return "now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** Small square thumbnail for an inline chat-message link preview; hides itself
 *  if the image 404s. Loads through our first-party /api/link-image proxy so a
 *  posted link's image host can't harvest every listener's IP (live-test review
 *  2026-08-05). */
function LinkThumb({ src }: { src: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/link-image?url=${encodeURIComponent(src)}`}
      alt=""
      loading="lazy"
      onError={() => setBroken(true)}
      className="h-12 w-12 shrink-0 rounded-md border border-line object-cover"
    />
  );
}

/** One item in the merged chat+links stream (Phase 11). Both carry id +
 *  created_at; the stream interleaves them chronologically and a local filter
 *  narrows to chat-only / links-only / blended (default). */
type StreamItem =
  | { kind: "message"; id: string; createdAt: string; msg: ChatMessage }
  | { kind: "link"; id: string; createdAt: string; lnk: Link }
  // match events drop into the feed as they happen (founder 2026-09-22);
  // derived per render from the stats poll, never stored in messages state
  | { kind: "event"; id: string; createdAt: string; ev: MatchEventItem };

type StreamFilter = "blended" | "chat" | "links";
type SortMode = "new" | "top" | "controversial";

// how many reply levels nest inline before a "Continue this thread →" jump into
// the focused overlay (Reddit's permalink pattern); keeps a 50%/phone column legible
const MAX_INLINE_DEPTH = 4;

/** Reddit-style controversy: high only when up and down are both large and close
 *  (lots of engagement, evenly split). Zero unless there are both up and downvotes. */
function controversyScore(up: number, down: number): number {
  if (up <= 0 || down <= 0) return 0;
  return (up + down) * (Math.min(up, down) / Math.max(up, down));
}

/** Compare two values for a descending ranked sort, newest-first as the tiebreak. */
function rankCompare(
  aVal: number,
  bVal: number,
  aCreated: string,
  bCreated: string,
): number {
  if (bVal !== aVal) return bVal - aVal;
  return aCreated < bCreated ? 1 : aCreated > bCreated ? -1 : 0;
}

function LiveChat({
  room,
  roomState,
  viewer,
  viewerFollowsCommentator,
  messages,
  myVotes,
  links,
  myLinkVotes,
  linksOpen,
  onLinkSubmitted,
  onRefresh,
  onDeleteMessage,
  watching,
  conn,
  onSent,
  sliderAgg,
  mySliderValue,
  predictionAgg,
  myPrediction,
  activePoll,
  myPollVote,
  broadcastStart,
  chatOpen,
  onComposerFocus,
  matchEvents,
}: {
  room: RoomInfo;
  roomState: RoomState;
  viewer: Viewer;
  viewerFollowsCommentator: boolean;
  messages: ChatMessage[];
  myVotes: Record<string, 1 | -1>;
  links: Link[];
  myLinkVotes: Record<string, 1 | -1>;
  linksOpen: boolean;
  onLinkSubmitted: (l: Link) => void;
  onRefresh: () => Promise<void>;
  /** author deleting their own message; resolves false on failure */
  onDeleteMessage: (id: string) => Promise<boolean>;
  watching: number | null;
  conn: ConnState;
  onSent: (m: ChatMessage) => void;
  sliderAgg: SliderAggregate;
  mySliderValue: number | null;
  predictionAgg: PredictionAggregate;
  myPrediction: MyPrediction;
  activePoll: PollState;
  myPollVote: MyPollVote;
  broadcastStart: string | null;
  chatOpen: boolean;
  /** the chat input gained/lost focus — the room hides the mobile tab bar while
   *  typing so only the composer sits above the keyboard (founder 2026-08-05) */
  onComposerFocus?: (focused: boolean) => void;
  /** goals/cards + clock landmarks, pre-stamped with wall times */
  matchEvents: MatchEventItem[];
}) {
  const pathname = usePathname();
  const signinHref = `/signin?next=${encodeURIComponent(pathname ?? "")}`;
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [votes, setVotes] = useState(myVotes);
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const toast = useToast();
  const [linkVotes, setLinkVotes] = useState(myLinkVotes);
  const [streamFilter, setStreamFilter] = useState<StreamFilter>("blended");
  const [sortMode, setSortMode] = useState<SortMode>("new");
  // frozen top-level display order for the ranked (non-"new") modes — so live
  // votes/inserts don't re-rank under the reader; new items batch behind a pill
  const [frozenIds, setFrozenIds] = useState<string[] | null>(null);
  // Refresh button state. It previously had NO feedback and swallowed failures,
  // so a tap was indistinguishable from a no-op — and in the ranked sort modes
  // the frozen order meant nothing visibly changed either (feedback 2026-08-05).
  const [refreshing, setRefreshing] = useState(false);
  const [refreshState, setRefreshState] = useState<"ok" | "fail" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  async function deleteOwnMessage(id: string) {
    if (deletingId) return;
    if (!window.confirm("Delete this message? This can't be undone.")) return;
    setDeletingId(id);
    const ok = await onDeleteMessage(id);
    setDeletingId(null);
    if (!ok) toast("Couldn't delete that message.");
  }
  async function doRefresh() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshState(null);
    try {
      await onRefresh();
      setFrozenIds(null); // unfreeze so a ranked list actually re-orders
      setUnread(0);
      setRefreshState("ok");
    } catch {
      setRefreshState("fail");
    } finally {
      setRefreshing(false);
      setTimeout(() => setRefreshState(null), 2200);
    }
  }
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState("");
  const [submittingLink, setSubmittingLink] = useState(false);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  // threading (Phase 11 Slice 3): which node has its reply box open, the draft,
  // the set of collapsed roots, and a node focused full-depth in the overlay
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focusRoot, setFocusRoot] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const pinnedRef = useRef(true); // user is at/near the bottom
  const prevLenRef = useRef(0); // length of the merged stream last render
  const filterRef = useRef<StreamFilter>("blended");
  const [unread, setUnread] = useState(0);
  const NEAR_BOTTOM_PX = 64;

  // saved filter + sort (localStorage, per-device); load after mount to avoid an SSR mismatch
  useEffect(() => {
    try {
      const s = localStorage.getItem("fc:streamFilter");
      if (s === "chat" || s === "links" || s === "blended") setStreamFilter(s);
      const sm = localStorage.getItem("fc:sortMode");
      if (sm === "new" || sm === "top" || sm === "controversial") setSortMode(sm);
    } catch {
      /* ignore */
    }
  }, []);
  function changeFilter(f: StreamFilter) {
    setStreamFilter(f);
    try {
      localStorage.setItem("fc:streamFilter", f);
    } catch {
      /* ignore */
    }
  }
  function changeSort(mode: SortMode) {
    setSortMode(mode);
    setUnread(0); // the chronological unread count is meaningless in ranked modes
    try {
      localStorage.setItem("fc:sortMode", mode);
    } catch {
      /* ignore */
    }
  }

  const messageIds = useMemo(() => new Set(messages.map((m) => m.id)), [messages]);

  // the merged stream is TOP-LEVEL items only (roots + links) interleaved by
  // created_at; replies hang off their root via childrenByParent (Phase 11). A
  // reply whose parent isn't loaded (root past the fetch window, or an ancestor
  // hidden by RLS) is surfaced as a top-level item rather than silently dropped.
  const streamItems = useMemo<StreamItem[]>(() => {
    // links are retired (they render inline in chat now) — the stream is chat
    // top-level items only; replies hang off their root via childrenByParent.
    // Match events interleave by their synthesized wall time (founder
    // 2026-09-22); they come from props each render, so a snapshot refresh
    // can never drop or duplicate them.
    const items: StreamItem[] = [];
    for (const m of messages)
      if (!m.parent_id || !messageIds.has(m.parent_id))
        items.push({ kind: "message", id: m.id, createdAt: m.created_at, msg: m });
    for (const ev of matchEvents)
      items.push({ kind: "event", id: ev.id, createdAt: ev.createdAt, ev });
    items.sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
    );
    return items;
  }, [messages, messageIds, matchEvents]);

  // parent id -> its direct replies, each list chronological (Slice 3; vote-sort
  // comes in Slice 4). Rebuilt whenever a message/reply arrives.
  const childrenByParent = useMemo(() => {
    const map = new Map<string, ChatMessage[]>();
    for (const m of messages) {
      if (!m.parent_id) continue;
      const arr = map.get(m.parent_id);
      if (arr) arr.push(m);
      else map.set(m.parent_id, [m]);
    }
    for (const arr of map.values())
      arr.sort((a, b) => {
        if (sortMode === "top")
          return rankCompare(Number(a.score), Number(b.score), a.created_at, b.created_at);
        if (sortMode === "controversial")
          return rankCompare(
            controversyScore(a.up_count, a.down_count),
            controversyScore(b.up_count, b.down_count),
            a.created_at,
            b.created_at,
          );
        return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
      });
    return map;
  }, [messages, sortMode]);

  const itemRank = (it: StreamItem, mode: Exclude<SortMode, "new">) => {
    // events carry no votes: rank them below any zero-score take (the ranked
    // modes are about opinions; chronology lives in "New")
    if (it.kind === "event") return -0.5;
    const up = it.kind === "message" ? it.msg.up_count : it.lnk.up_count;
    const down = it.kind === "message" ? it.msg.down_count : it.lnk.down_count;
    // score is a Postgres numeric, which hydrates as a string on the SSR path
    const score = Number(it.kind === "message" ? it.msg.score : it.lnk.score);
    return mode === "top" ? score : controversyScore(up, down);
  };

  // streamItems sorted by the active mode ("new" stays chronological asc — the
  // pin-to-bottom default; top/controversial rank highest-first)
  const sortedItems = useMemo(() => {
    if (sortMode === "new") return streamItems;
    return [...streamItems].sort((a, b) =>
      rankCompare(itemRank(a, sortMode), itemRank(b, sortMode), a.createdAt, b.createdAt),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamItems, sortMode]);

  const itemById = useMemo(() => {
    const m = new Map<string, StreamItem>();
    for (const it of streamItems) m.set(it.id, it);
    return m;
  }, [streamItems]);

  // (re)freeze the order on entering a ranked mode AND when the filter changes
  // (so a stale cross-filter snapshot never drops items / inflates the pill);
  // NOT on data change — that's the whole point of freezing
  useEffect(() => {
    if (sortMode === "new") setFrozenIds(null);
    else setFrozenIds(sortedItems.map((i) => i.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortMode, streamFilter]);

  // what renders: live in "new"; the frozen snapshot (live data looked up per id)
  // in ranked modes, so order holds steady while counts still update
  const displayItems = useMemo(() => {
    if (sortMode === "new" || !frozenIds) return sortedItems;
    const out: StreamItem[] = [];
    for (const id of frozenIds) {
      const it = itemById.get(id);
      if (it) out.push(it);
    }
    return out;
  }, [sortMode, frozenIds, sortedItems, itemById]);

  const pendingCount = useMemo(() => {
    if (sortMode === "new" || !frozenIds) return 0;
    const frozen = new Set(frozenIds);
    return streamItems.reduce((n, it) => n + (frozen.has(it.id) ? 0 : 1), 0);
  }, [sortMode, frozenIds, streamItems]);

  function refreshSort() {
    setFrozenIds(sortedItems.map((i) => i.id));
  }

  function scrollChatToBottom() {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    pinnedRef.current = true;
    setUnread(0);
  }
  function onChatScroll() {
    const el = listRef.current;
    if (!el) return;
    pinnedRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
    if (pinnedRef.current) setUnread(0); // React bails out if already 0
  }

  // open pinned to the latest message (matches the prior always-scroll behavior)
  useEffect(() => {
    scrollChatToBottom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // on new messages: follow only if the user is pinned to the bottom (or it's
  // their own send); otherwise hold their scroll position and count unread so
  // reading history during a busy match isn't yanked away (M-12, audit)
  useLayoutEffect(() => {
    // ranked modes (top/controversial) freeze the order + batch new items, so no
    // pin-to-bottom there; only the chronological "new" mode follows live inserts
    if (sortMode !== "new") {
      prevLenRef.current = streamItems.length;
      filterRef.current = streamFilter;
      return;
    }
    const el = listRef.current;
    const prevLen = prevLenRef.current;
    const filterChanged = filterRef.current !== streamFilter;
    prevLenRef.current = streamItems.length;
    filterRef.current = streamFilter;
    // a filter switch changes the list length with no live insert — re-pin if the
    // reader was at the bottom, but never count it as unread
    if (filterChanged) {
      if (el && pinnedRef.current) {
        requestAnimationFrame(() => {
          const e = listRef.current;
          if (e) e.scrollTop = e.scrollHeight;
        });
      }
      return;
    }
    if (!el || streamItems.length <= prevLen) return; // only react to growth
    const newest = streamItems[streamItems.length - 1];
    const newestUser =
      newest?.kind === "message"
        ? newest.msg.user_id
        : newest?.kind === "link"
          ? newest.lnk.user_id
          : undefined;
    // an event item has no author and an anon viewer has no id: undefined ===
    // undefined must NOT read as "own message" and yank the reader to the
    // bottom on every goal (review finding)
    const isOwn = newestUser !== undefined && newestUser === viewer?.userId;
    const visible = el.clientHeight > 0; // chat tab hidden on mobile -> 0
    if (isOwn || (visible && pinnedRef.current)) {
      requestAnimationFrame(() => {
        const e = listRef.current;
        if (e) e.scrollTop = e.scrollHeight;
      });
      setUnread(0);
    } else {
      setUnread((n) => n + (streamItems.length - prevLen));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamItems.length, streamFilter, sortMode, viewer?.userId]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    setNotice(null);
    // .catch: a NETWORK-level rejection (wifi drops, phone loses signal) makes
    // the await throw, which would skip setSending(false) and leave the
    // composer disabled for the rest of the show with nothing on screen saying
    // why. A non-OK response was always handled; an unreachable server was not.
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, body: draft.trim() }),
    }).catch(() => null);
    setSending(false);
    if (!res) {
      setNotice("Couldn't send. Check your connection and try again.");
      return;
    }
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body.message) onSent(body.message);
      setDraft("");
    } else {
      const body = await res.json().catch(() => ({}));
      setNotice(body.error ?? "Couldn't send - try again.");
    }
  }

  async function vote(messageId: string, value: 1 | -1 | 0) {
    // for rollback if the write fails (index access can be absent at runtime)
    const prev = (votes[messageId] as 1 | -1 | 0 | undefined) ?? 0;
    setVotes((p) => {
      const next = { ...p };
      if (value === 0) delete next[messageId];
      else next[messageId] = value;
      return next;
    });
    const res = await fetch("/api/chat/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId, value }),
    }).catch(() => null);
    if (!res?.ok) {
      setVotes((p) => {
        const next = { ...p };
        if (prev === 0) delete next[messageId];
        else next[messageId] = prev;
        return next;
      });
      toast("Couldn't record your vote.");
    }
  }

  async function flag(messageId: string) {
    setFlagged((prev) => new Set(prev).add(messageId));
    const res = await fetch("/api/chat/flag", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 429) setNotice(body.error);
    }
  }

  async function hide(messageId: string) {
    await fetch("/api/chat/hide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId }),
    });
  }

  async function linkVote(linkId: string, value: 1 | -1 | 0) {
    const prev = (linkVotes[linkId] as 1 | -1 | 0 | undefined) ?? 0;
    setLinkVotes((p) => {
      const next = { ...p };
      if (value === 0) delete next[linkId];
      else next[linkId] = value;
      return next;
    });
    const res = await fetch("/api/links/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkId, value }),
    }).catch(() => null);
    if (!res?.ok) {
      setLinkVotes((p) => {
        const next = { ...p };
        if (prev === 0) delete next[linkId];
        else next[linkId] = prev;
        return next;
      });
      toast("Couldn't record your vote.");
    }
  }

  async function submitLink(e: React.FormEvent) {
    e.preventDefault();
    if (!linkDraft.trim() || submittingLink) return;
    setSubmittingLink(true);
    setLinkNotice(null);
    const res = await fetch("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, url: linkDraft.trim() }),
    });
    setSubmittingLink(false);
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body.link) onLinkSubmitted(body.link);
      setLinkDraft("");
      setLinkOpen(false);
    } else {
      const body = await res.json().catch(() => ({}));
      setLinkNotice(body.error ?? "Couldn't submit that link.");
    }
  }

  const inputsOpen = INPUTS_OPEN.includes(roomState);
  const isRoomCommentator = viewer?.isRoomCommentator ?? false;
  const canType =
    viewer !== null &&
    (inputsOpen ||
      (roomState === "waiting" && (isRoomCommentator || chatOpen)));
  const canSubmitLink =
    viewer !== null &&
    (inputsOpen ||
      (roomState === "waiting" && (isRoomCommentator || linksOpen)));

  function toggleCollapse(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function sendReply(e: React.FormEvent, parentId: string) {
    e.preventDefault();
    if (!replyDraft.trim() || replyBusy) return;
    setReplyBusy(true);
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, body: replyDraft.trim(), parentId }),
    });
    setReplyBusy(false);
    if (res.ok) {
      const body = await res.json().catch(() => ({}));
      if (body.message) onSent(body.message); // appendMessage → tree rebuilds
      setReplyDraft("");
      setReplyTo(null);
      setCollapsed((prev) => {
        // make sure the parent is expanded so the new reply is visible
        if (!prev.has(parentId)) return prev;
        const next = new Set(prev);
        next.delete(parentId);
        return next;
      });
    } else {
      const body = await res.json().catch(() => ({}));
      toast(body.error ?? "Couldn't post your reply.");
    }
  }

  // one message + its reply subtree. Indents inline up to MAX_INLINE_DEPTH, then
  // offers a "Continue this thread →" jump into the focused overlay.
  function renderNode(m: ChatMessage, depth: number): React.ReactNode {
    const kids = childrenByParent.get(m.id) ?? [];
    const isCollapsed = collapsed.has(m.id);
    const isCommentator = m.author?.role === "commentator";
    const isOwn = viewer?.userId === m.user_id;
    // links live in chat now: strip the URL from the visible text (it renders as
    // the card below). A link-only message shows just the card.
    const displayBody = m.link_url
      ? m.body.replace(/https?:\/\/[^\s]+/i, "").replace(/\s+/g, " ").trim()
      : m.body;
    return (
      <li
        key={m.id}
        className={depth === 0 ? "border-t border-line/60 py-1.5 first:border-t-0 lg:py-2.5" : ""}
      >
        {m.hidden_by ? (
          <div className="rounded-lg px-3 py-2 text-xs text-secondary italic">
            Message hidden{m.hidden_by === "flags" ? " by community flags" : ""}
          </div>
        ) : m.deleted_at ? (
          /* author deleted it — tombstone keeps the thread readable */
          <div className="rounded-lg px-3 py-2 text-xs text-secondary italic">
            Message deleted by the author
          </div>
        ) : (
          <div
            className={`group rounded-lg px-2 py-1 lg:py-1.5 ${
              isCommentator
                ? "border-l-2 border-red bg-inset"
                : isOwn
                  ? "bg-raised/50"
                  : ""
            }`}
          >
            <div className="flex gap-2.5">
              {/* FR-26: tapping a chat avatar opens a profile popover */}
              {m.author?.username ? (
                <ProfilePopover
                  username={m.author.username}
                  className="mt-0.5 shrink-0 self-start"
                >
                  <Avatar
                    src={m.author?.avatar_url}
                    name={m.author?.username}
                    size={30}
                  />
                </ProfilePopover>
              ) : (
                <Avatar
                  src={m.author?.avatar_url}
                  name={m.author?.username}
                  size={30}
                  className="mt-0.5 self-start"
                />
              )}
              <div className="min-w-0 flex-1">
                {/* header: name · host badge · time · (mod actions) */}
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[15px] font-extrabold ${isCommentator ? "text-red" : ""}`}
                  >
                    {m.author?.username ?? "…"}
                  </span>
                  {isCommentator && (
                    <span className="border border-red/50 px-1.5 py-0.5 font-mono text-[10px] tracking-[0.1em] text-red uppercase">
                      Host
                    </span>
                  )}
                  <span
                    suppressHydrationWarning
                    className="font-mono text-[12px] text-secondary tabular-nums"
                  >
                    {timeAgo(m.created_at)}
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-1 text-xs">
                    {viewer && !isOwn && !flagged.has(m.id) && (
                      <button
                        type="button"
                        aria-label="Flag message"
                        title="Flag message"
                        onClick={() => flag(m.id)}
                        className="px-1 text-secondary opacity-0 transition-opacity group-hover:opacity-100 hover:text-red focus-visible:opacity-100"
                      >
                        ⚑
                      </button>
                    )}
                    {viewer?.isModerator && (
                      <button
                        type="button"
                        aria-label="Hide message"
                        title="Hide message"
                        onClick={() => hide(m.id)}
                        className="px-1 text-secondary hover:text-red"
                      >
                        ✕
                      </button>
                    )}
                  </span>
                </div>
                {/* body 17px (founder 2026-09-23: the message text itself must
                    be bigger; usernames stay as they are) */}
                <p className="mt-0.5 text-[17px] leading-snug lg:leading-[1.5]">{displayBody}</p>
                {/* inline link card */}
                {m.link_url && (
                  <a
                    href={m.link_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="mt-2 flex gap-2 border border-line bg-canvas p-1.5 hover:bg-raised"
                  >
                    <span className="flex min-w-0 flex-1 flex-col justify-center">
                      <span className="line-clamp-2 text-[13.5px] font-semibold leading-snug hover:underline">
                        {m.link_title ?? m.link_url}
                      </span>
                      <span className="mt-0.5 truncate text-[12px] text-secondary">
                        {m.link_domain ?? ""}
                      </span>
                    </span>
                    {m.link_image && <LinkThumb src={m.link_image} />}
                  </a>
                )}
                {/* actions: vote · reply */}
                <div className="mt-1.5 flex items-center gap-3">
                  <VoteArrows
                    up={m.up_count}
                    down={m.down_count}
                    myVote={votes[m.id]}
                    disabled={!viewer}
                    onVote={(v) => vote(m.id, v)}
                  />
                  {canType && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(replyTo === m.id ? null : m.id);
                        setReplyDraft("");
                      }}
                      className="text-[11.5px] font-semibold text-secondary hover:text-primary"
                    >
                      Reply
                    </button>
                  )}
                  {/* author-only delete (founder feedback 2026-08-05). Soft:
                      the tombstone keeps any replies intact. */}
                  {viewer?.userId === m.user_id && !m.deleted_at && (
                    <button
                      type="button"
                      onClick={() => void deleteOwnMessage(m.id)}
                      disabled={deletingId === m.id}
                      className="text-[11.5px] font-semibold text-secondary hover:text-red disabled:opacity-60"
                    >
                      {deletingId === m.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </div>
                {/* replies toggle */}
                {kids.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleCollapse(m.id)}
                    aria-expanded={!isCollapsed}
                    className="mt-1 text-xs font-semibold text-secondary hover:text-primary"
                  >
                    {isCollapsed
                      ? `▸ ${kids.length} ${kids.length === 1 ? "reply" : "replies"}`
                      : "▾ hide replies"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {replyTo === m.id && canType && !room.demo && (
          <form onSubmit={(e) => sendReply(e, m.id)} className="mt-1 ml-7 flex gap-2">
            <input
              type="text"
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              maxLength={500}
              placeholder="Reply…"
              aria-label="Reply"
              autoFocus
              className="h-9 min-w-0 flex-1 border border-line bg-canvas px-3 text-sm placeholder:text-secondary"
            />
            <button
              type="submit"
              disabled={replyBusy || !replyDraft.trim()}
              className="h-9 shrink-0 bg-red-fill px-3 text-sm font-semibold text-on-red disabled:opacity-60"
            >
              Reply
            </button>
            <button
              type="button"
              onClick={() => {
                setReplyTo(null);
                setReplyDraft("");
              }}
              aria-label="Cancel reply"
              className="h-9 shrink-0 px-1 text-sm text-secondary hover:text-primary"
            >
              ✕
            </button>
          </form>
        )}

        {/* a hidden node never renders its replies — matches the reload path
            (RLS drops a hidden root's whole thread) and stops moderated content
            from carrying a visible reply pile live */}
        {/* a deleted node still shows its replies — only moderation collapses a
            subtree; deleting your own comment shouldn't erase other people's */}
        {!m.hidden_by &&
          kids.length > 0 &&
          !isCollapsed &&
          (depth < MAX_INLINE_DEPTH ? (
            <ul className="mt-1 ml-3 space-y-1 border-l border-line pl-2">
              {kids.map((k) => renderNode(k, depth + 1))}
            </ul>
          ) : (
            <button
              type="button"
              onClick={() => setFocusRoot(m.id)}
              className="mt-1 ml-7 text-xs font-semibold text-red hover:underline"
            >
              Continue this thread ({kids.length}) →
            </button>
          ))}
      </li>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* one compact bar: refresh (left) + sort (right). The Chat/Links filter is
          gone — links live inline in chat now (founder 2026-06-29). A connection
          problem still surfaces here; the "N new" pill drops below. */}
      <div className="flex items-center justify-between gap-3 border-b border-line px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {conn !== "connected" && (
            <span
              title={conn === "broken" ? "Live updates unavailable - refresh to retry" : "Connecting…"}
              className={`shrink-0 text-[11px] ${conn === "broken" ? "text-red" : "text-secondary"}`}
            >
              {conn === "broken" ? "⚠ offline" : "…"}
            </span>
          )}
          <button
            type="button"
            onClick={() => void doRefresh()}
            disabled={refreshing}
            aria-label="Refresh chat"
            title="Refresh chat"
            aria-live="polite"
            className={`flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[10px] tracking-[0.04em] uppercase transition-colors disabled:opacity-70 ${
              refreshState === "fail"
                ? "border-red text-red"
                : refreshState === "ok"
                  ? "border-green text-green"
                  : "border-line text-secondary hover:border-red hover:text-primary"
            }`}
          >
            <span
              aria-hidden="true"
              className={refreshing ? "inline-block animate-spin" : ""}
            >
              ↻
            </span>{" "}
            {refreshing
              ? "Refreshing"
              : refreshState === "ok"
                ? "Updated"
                : refreshState === "fail"
                  ? "Failed"
                  : "Refresh"}
          </button>
        </div>
        <div
          className="flex shrink-0 items-center gap-1 font-mono text-[10px] tracking-[0.04em]"
          role="tablist"
          aria-label="Sort order"
        >
          {(["new", "top", "controversial"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={sortMode === s}
              onClick={() => changeSort(s)}
              className={`rounded-md px-2 py-1 uppercase transition-colors ${
                sortMode === s
                  ? "bg-inverted font-bold text-inverted-fg"
                  : "text-secondary hover:text-primary"
              }`}
            >
              {s === "new" ? "New" : s === "top" ? "Top" : "Controversial"}
            </button>
          ))}
        </div>
      </div>
      {pendingCount > 0 && (
        <button
          type="button"
          onClick={refreshSort}
          className="block w-full border-b border-line bg-red/15 py-1 text-center text-xs font-semibold text-red tabular-nums"
        >
          {pendingCount} new · tap to refresh
        </button>
      )}

      {roomState === "waiting" && !room.demo && (
        <Countdown targetIso={broadcastStart} />
      )}

      <ul
        ref={listRef}
        onScroll={onChatScroll}
        className="flex-1 overflow-y-auto overscroll-contain px-1.5"
      >
        {displayItems.map((item) =>
          item.kind === "link" ? (
            <LinkCard
              key={item.id}
              link={item.lnk}
              myVote={linkVotes[item.id]}
              canVote={viewer !== null}
              onVote={(v) => linkVote(item.id, v)}
            />
          ) : item.kind === "event" ? (
            <EventRow key={item.id} ev={item.ev} />
          ) : (
            renderNode(item.msg, 0)
          ),
        )}
        {displayItems.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-secondary">
            {roomState === "waiting"
              ? "The commentator will be along shortly."
              : "Nothing here yet - say hello."}
          </li>
        )}
      </ul>

      {/* new-messages affordance — chronological mode only; ranked modes use the
          "N new — refresh" pill instead (mutually exclusive) */}
      {sortMode === "new" && unread > 0 && (
        <button
          type="button"
          onClick={scrollChatToBottom}
          className="z-10 mx-auto -mt-9 mb-1 block rounded-full bg-red-fill px-3 py-1 text-xs font-semibold text-on-red tabular-nums"
        >
          {unread} new {unread === 1 ? "message" : "messages"} ↓
        </button>
      )}

      {/* score predictor + half-time poll moved OUT of the mobile chat stream
          into the Polls bottom-bar tab (founder 2026-08-05); desktop shows them
          in the chat column's Polls tab. Player ratings: desktop → Polls tab,
          mobile → under STATS (founder 2026-07-02). */}

      {room.demo ? (
        // demo room: chat is read-only for everyone. Replaces the sign-in wall
        // AND the waiting banner so the message list runs full-height with just
        // a disabled composer noting it's a demo.
        <div className="border-t border-line p-2">
          <input
            type="text"
            disabled
            placeholder="Chat disabled for the demo room."
            aria-label="Chat disabled for the demo room"
            className="h-11 w-full cursor-not-allowed border border-line bg-inset px-3.5 text-sm opacity-70 placeholder:text-secondary"
          />
        </div>
      ) : !viewer ? (
        <div className="border-t border-line p-3">
          <div className="rounded-xl border-[0.75px] border-line bg-raised p-4 text-center">
            <p className="text-sm text-secondary">
              You&apos;re listening as a guest. Join in to chat, vote, ask
              questions, and request to talk.
            </p>
            <a
              href={signinHref}
              className="mt-3 inline-flex h-11 items-center bg-red-fill px-5 text-sm font-semibold text-on-red"
            >
              Sign in to join
            </a>
          </div>
          {inputsOpen && (
            <div className="mt-3">
              <AggregateMeter agg={sliderAgg} />
            </div>
          )}
        </div>
      ) : roomState === "wrapped" ? (
        <div className="border-t border-line p-3">
          <div className="rounded-xl border-[0.75px] border-line bg-raised p-4 text-center">
            <p className="text-sm">That&apos;s full time on the show.</p>
            {!isRoomCommentator &&
              (viewerFollowsCommentator ? (
                <p className="mt-1 text-xs text-secondary">
                  You follow{" "}
                  <a
                    href={`/${room.commentatorUsername}`}
                    className="font-semibold text-red hover:underline"
                  >
                    {room.commentatorUsername}
                  </a>
                  . See you next time.
                </p>
              ) : (
                <div className="mt-3 flex flex-col items-center gap-2">
                  <p className="text-xs text-secondary">
                    Enjoyed it? Follow{" "}
                    <a
                      href={`/${room.commentatorUsername}`}
                      className="font-semibold text-red hover:underline"
                    >
                      {room.commentatorUsername}
                    </a>{" "}
                    to catch the next one.
                  </p>
                  <FollowButton
                    commentatorId={room.commentatorId}
                    initialFollowing={false}
                  />
                </div>
              ))}
          </div>
        </div>
      ) : !canType ? (
        <div className="border-t border-line p-3">
          <p className="rounded-xl border-[0.75px] border-line bg-raised p-4 text-center text-sm text-secondary">
            Waiting room - the commentator opens chat when the show starts.
          </p>
        </div>
      ) : (
        <div className="relative space-y-2 border-t border-line p-2">
          {/* The floating-emoji reaction row (and the "Ask the host" pill that
              rode with it) was removed on BOTH platforms (founder 2026-08-05):
              the floats didn't read well and the row cost too much room. Asking
              the host lives on the Call In tab (mobile) and in the Ask Question
              button below (desktop). The reaction transport is left in place but
              dormant — nothing can send one now. */}
          {notice && (
            <p role="alert" className="rounded-lg border border-line bg-raised px-3 py-1 text-xs text-secondary">
              {notice}
            </p>
          )}
          {/* one compact row — links go straight in the message (they unfurl into
              an inline card); no separate link compose any more (founder 2026-06-29) */}
          <form onSubmit={send} className="flex items-center gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={500}
              placeholder={
                roomState === "waiting"
                  ? "Warm the room up"
                  : "Say something to the room…"
              }
              aria-label="Chat message"
              onFocus={() => onComposerFocus?.(true)}
              // delayed so a tap on Send (which blurs first) still lands before
              // the tab bar comes back and shifts the layout
              onBlur={() => setTimeout(() => onComposerFocus?.(false), 150)}
              className="h-11 min-w-0 flex-1 border border-line bg-inset px-3.5 text-sm placeholder:text-secondary focus:border-red focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label="Send message"
              className="flex h-11 w-11 shrink-0 items-center justify-center bg-red-fill text-on-red transition-colors hover:bg-red-hover disabled:opacity-60"
            >
              <span aria-hidden="true" className="text-lg leading-none">
                ↑
              </span>
            </button>
          </form>
          {/* desktop Ask + Request-to-talk moved to the info rail's CALL THE
              HOST box (founder 2026-09-22 ESPN layout) - a second instance
              here desynced against it (review finding). Mobile carries
              NOTHING here either: both live on the Call In tab (2026-08-05),
              so the chat footer is just the composer on every breakpoint. */}
          {inputsOpen && isRoomCommentator && (
            <div className="mt-1">
              <AggregateMeter agg={sliderAgg} />
            </div>
          )}
        </div>
      )}

      {/* focused single-thread overlay for chains past MAX_INLINE_DEPTH */}
      {focusRoot &&
        (() => {
          const root = messages.find((m) => m.id === focusRoot);
          if (!root) return null;
          return (
            <div
              className="fixed inset-0 z-50 flex flex-col bg-canvas/95"
              role="dialog"
              aria-modal="true"
              aria-label="Thread"
            >
              <div className="flex items-center gap-2 border-b border-line px-3 py-2">
                <button
                  type="button"
                  onClick={() => setFocusRoot(null)}
                  className="text-sm font-semibold text-secondary hover:text-primary"
                >
                  ← Back
                </button>
                <span className="text-sm font-semibold">Thread</span>
              </div>
              <ul className="flex-1 space-y-1 overflow-y-auto p-3">
                {renderNode(root, 0)}
              </ul>
            </div>
          );
        })()}
    </div>
  );
}

/* ----------------------------------------------------------------- links */

function LinkCard({
  link,
  myVote,
  canVote,
  onVote,
}: {
  link: Link;
  myVote: 1 | -1 | undefined;
  canVote: boolean;
  onVote: (v: 1 | -1 | 0) => void;
}) {
  const [imgBroken, setImgBroken] = useState(false);
  const showImage = link.og_image !== null && !imgBroken;

  // compact card (founder 2026-06-29, supersedes the 2026-06-11 "rich preview"
  // wide-image decision): title + domain + votes on the left, a small square
  // thumbnail on the right — keeps link cards from dwarfing the chat.
  return (
    <li className="border border-line bg-canvas p-3">
      <div className="flex gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="min-w-0"
          >
            <p className="line-clamp-2 text-sm font-semibold leading-snug hover:underline">
              {link.og_title ?? link.url}
            </p>
            <p className="mt-0.5 truncate text-xs text-secondary">{link.domain}</p>
          </a>
          <div className="mt-2 flex items-center gap-1">
            <button
              type="button"
              aria-label="Upvote link"
              aria-pressed={myVote === 1}
              disabled={!canVote}
              onClick={() => onVote(myVote === 1 ? 0 : 1)}
              className={`flex h-7 w-7 items-center justify-center rounded-md text-xs font-semibold hover:bg-raised ${myVote === 1 ? "text-green" : "text-secondary hover:text-green"}`}
            >
              ▲
            </button>
            <span className="min-w-4 text-center text-xs font-semibold tabular-nums">
              {link.up_count - link.down_count}
            </span>
            <button
              type="button"
              aria-label="Downvote link"
              aria-pressed={myVote === -1}
              disabled={!canVote}
              onClick={() => onVote(myVote === -1 ? 0 : -1)}
              className={`flex h-7 w-7 items-center justify-center rounded-md text-xs font-semibold hover:bg-raised ${myVote === -1 ? "text-red" : "text-secondary hover:text-red"}`}
            >
              ▼
            </button>
          </div>
        </div>
        {showImage && (
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="relative block h-20 w-20 shrink-0 self-start"
            aria-label={`Open ${link.og_title ?? link.url}`}
          >
            {/* proxied so the image host can't harvest listener IPs (2026-08-05) */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/link-image?url=${encodeURIComponent(link.og_image!)}`}
              alt=""
              loading="lazy"
              onError={() => setImgBroken(true)}
              className="h-20 w-20 rounded-lg border border-line object-cover"
            />
            <span className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center bg-black/55 text-[10px] leading-none text-white">
              ↗
            </span>
          </a>
        )}
      </div>
    </li>
  );
}
