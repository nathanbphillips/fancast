"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/track";
import { Avatar } from "@/components/Avatar";
import { RadioToggle } from "@/components/RadioToggle";
import { CallerActions } from "../CallerActions";
import type { ListenStatus, MicStatus, Speaker } from "./useRoomAudio";

/**
 * Audio bar contents (Phase 5).
 * - Listener: tap to listen / pause, live status, tech difficulties card.
 * - Elevated guest: "go on air" CTA, then the transformed ON AIR bar with
 *   mute + dominant Leave Air (FR-4.3).
 */

function PlayStopButton({
  status,
  onStart,
  onStop,
  ended = false,
}: {
  status: ListenStatus;
  onStart: () => void;
  onStop: () => void;
  /** the show is over: nothing to play, so the button goes inert (a tap would
   *  only swap "Show has ended" for a connection error) */
  ended?: boolean;
}) {
  const listening = status === "live";
  return (
    <button
      type="button"
      aria-label={ended ? "The show has ended" : listening ? "Stop listening" : "Tap to listen"}
      onClick={listening ? onStop : onStart}
      disabled={status === "connecting" || ended}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-fill text-on-red lg:h-14 lg:w-14 ${
        ended ? "disabled:cursor-not-allowed disabled:opacity-40" : "disabled:opacity-60"
      }`}
    >
      {status === "connecting" ? (
        <span className="h-4 w-4 animate-live-pulse rounded-full bg-on-red/70 lg:h-5 lg:w-5" aria-hidden="true" />
      ) : listening ? (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 fill-current lg:h-5 lg:w-5">
          <rect x="3" y="3" width="4" height="10" rx="1" />
          <rect x="9" y="3" width="4" height="10" rx="1" />
        </svg>
      ) : (
        <svg aria-hidden="true" viewBox="0 0 16 16" className="ml-0.5 h-4 w-4 fill-current lg:h-5 lg:w-5">
          <path d="M4 2.5v11l9-5.5-9-5.5z" />
        </svg>
      )}
    </button>
  );
}

/** Shown INSTEAD of the tech card when the host paused the recording and
 *  muted (founder 2026-08-22): a deliberate break, not a fault. */
export function BackShortlyCard() {
  return (
    <div className="flex-1 border border-line bg-canvas px-3 py-1.5">
      <p className="text-sm font-semibold">Back shortly. The commentator is taking a break.</p>
    </div>
  );
}

export function TechDifficultiesCard({ since }: { since: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const prolonged = since !== null && now - since > 15 * 60 * 1000;

  return (
    <div className="flex-1 border border-line bg-canvas px-3 py-1.5">
      <p className="text-sm font-semibold">
        Technical difficulties. The commentator will be right back.
      </p>
      {prolonged && (
        <p className="text-xs text-secondary">
          It&apos;s been a while; the broadcast may have ended.
        </p>
      )}
    </div>
  );
}

/** Volume slider. The audio engine scales the live path with a Web Audio gain
 *  node so this works on iOS, where element .volume is ignored. */
function VolumeSlider({
  volume,
  onChange,
  className,
}: {
  volume: number;
  onChange: (v: number) => void;
  className?: string;
}) {
  return (
    <span className={`flex items-center gap-2 ${className ?? ""}`}>
      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-secondary">
        <path d="M2 6h2.5L8 3v10L4.5 10H2z" className="fill-current" />
        {volume > 0.02 && (
          <path
            d="M10.5 5.5a3 3 0 010 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
        )}
      </svg>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={volume}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label="Volume"
        className="h-1 flex-1 cursor-pointer accent-red lg:h-1.5"
      />
    </span>
  );
}

/** Sync-to-TV controls (the listening delay): −.5 / Sync +Xs / +.5. Hidden in
 *  radio mode per FR-6.5. Returns null when sync isn't supported. */
function SyncControls({
  syncRequested,
  syncEffective,
  syncSupported,
  radioActive,
  listenStatus,
  onSyncAdjust,
  onOpenSync,
  className = "shrink-0",
}: {
  syncRequested: number;
  syncEffective: number;
  syncSupported: boolean;
  radioActive: boolean;
  listenStatus: ListenStatus;
  onSyncAdjust: (seconds: number) => void;
  onOpenSync: () => void;
  className?: string;
}) {
  if (radioActive || !syncSupported) return null;
  return (
    <span className={`flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={() => onSyncAdjust(-0.5)}
        aria-label="Half a second less delay"
        className="h-11 shrink-0 border border-line px-3 font-mono text-[10px] tabular-nums text-secondary transition-colors hover:border-red hover:text-primary lg:h-12 lg:px-4 lg:text-[14px]"
      >
        −0.5s
      </button>
      <button
        type="button"
        onClick={onOpenSync}
        aria-label="Sync to my TV"
        title="Sync to my TV"
        className="flex h-11 flex-1 items-center justify-center gap-1.5 bg-red-fill px-4 font-mono text-[10px] font-bold tracking-[0.06em] text-on-red transition-opacity hover:opacity-90 lg:h-12 lg:px-6 lg:text-[14px]"
      >
        ◎ Sync now
        {syncRequested > 0 && (
          <span className="tabular-nums opacity-80">+{syncRequested.toFixed(1)}s</span>
        )}
        {listenStatus === "live" && syncRequested > syncEffective + 0.5 && (
          <span className="text-red tabular-nums">▸{syncEffective.toFixed(0)}s</span>
        )}
      </button>
      <button
        type="button"
        onClick={() => onSyncAdjust(0.5)}
        aria-label="Half a second more delay"
        className="h-11 shrink-0 border border-line px-3 font-mono text-[10px] tabular-nums text-secondary transition-colors hover:border-red hover:text-primary lg:h-12 lg:px-4 lg:text-[14px]"
      >
        +0.5s
      </button>
      {syncRequested > 0 && (
        <button
          type="button"
          onClick={() => onSyncAdjust(-syncRequested)}
          aria-label="Jump back to live"
          title="Drop the delay and jump to the live edge"
          className="flex h-11 shrink-0 items-center gap-1.5 border border-red px-2.5 font-mono text-[10px] tracking-[0.06em] text-red transition-colors hover:bg-raised lg:h-12 lg:px-3.5 lg:text-[13px]"
        >
          <span
            aria-hidden="true"
            className="h-[5px] w-[5px] animate-fcpulse rounded-full bg-red-fill"
          />
          LIVE
        </button>
      )}
    </span>
  );
}

/** 3-letter team code for the compact score readout (matches MatchHeader). */
function abbr3(s: string): string {
  return s.replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase();
}

/** "2–1", or just "v" while the score is held back by a sync delay. */
function ScorePair({
  home,
  away,
  spaced = false,
}: {
  home: number | null;
  away: number | null;
  spaced?: boolean;
}) {
  const gap = spaced ? " " : "";
  if (home === null || away === null) {
    return <span className="font-normal text-secondary">v</span>;
  }
  return (
    <>
      {home}
      {gap}
      <span className="font-normal text-secondary">–</span>
      {gap}
      {away}
    </>
  );
}

/** Little animated EQ bars shown while live audio is playing (decorative). */
function EqTicks({ h = 14 }: { h?: number }) {
  return (
    <span aria-hidden="true" className="flex items-end gap-0.5" style={{ height: h }}>
      {[0, 0.18, 0.36].map((d) => (
        <span
          key={d}
          className="animate-fceq w-[3px] bg-red-fill"
          style={{ height: h, transformOrigin: "bottom", animationDelay: `${d}s` }}
        />
      ))}
    </span>
  );
}

export function ListenerBar({
  commentator,
  home,
  away,
  leaveHref = "/matches",
  live,
  listenStatus,
  onStart,
  onStop,
  techDifficulties,
  techSince,
  breakNotice = false,
  canPublish,
  micStatus,
  micMuted,
  micError,
  autoOnAir = false,
  onGoOnAir,
  onLeaveAir,
  onToggleMute,
  radioUrl,
  radioActive,
  onRadioToggle,
  syncRequested,
  syncEffective,
  syncSupported,
  onSyncAdjust,
  onOpenSync,
  volume,
  onVolumeChange,
  homeScore,
  awayScore,
  clock,
  speakers = [],
  discussion = false,
  ended = false,
  hideSync = false,
}: {
  commentator: string;
  /** team names for the transport's score readout (mobile) */
  home: string;
  away: string;
  leaveHref?: string;
  /** on-air roster so listeners can see who's speaking (audit 2026-07-02) */
  speakers?: Speaker[];
  live: boolean;
  listenStatus: ListenStatus;
  onStart: () => void;
  onStop: () => void;
  techDifficulties: boolean;
  techSince: number | null;
  /** host paused the recording AND muted: show "back shortly", not a fault */
  breakNotice?: boolean;
  canPublish: boolean;
  micStatus: MicStatus;
  micMuted: boolean;
  /** why the mic couldn't start (e.g. denied permission), shown by the caller CTA */
  micError?: string | null;
  /** the host just accepted them and the mic is auto-starting — show progress,
   *  never a "Go on air" step (founder 2026-08-05) */
  autoOnAir?: boolean;
  onGoOnAir: () => void;
  onLeaveAir: () => void;
  onToggleMute: () => void;
  radioUrl: string | null;
  radioActive: boolean;
  onRadioToggle: (next: boolean) => void;
  syncRequested: number;
  syncEffective: number;
  syncSupported: boolean;
  onSyncAdjust: (seconds: number) => void;
  onOpenSync: () => void;
  volume: number;
  onVolumeChange: (v: number) => void;
  homeScore: number | null;
  awayScore: number | null;
  /** the host's clock minus THIS listener's sync delay: the match time they're
   *  hearing; matches their telly once synced (founder 2026-07-02) */
  clock?: string;
  /** discussion (non-match) room: hide the scoreboard + sync-to-TV bits */
  discussion?: boolean;
  /** the host ended the broadcast (room wrapped): the bar says so and points
   *  to future matches instead of waiting for a show (founder 2026-09-23) */
  ended?: boolean;
  /** drop the sync controls: an ended show has nothing to sync to (founder
   *  2026-09-23; the demo room keeps them on show, so it is its own flag) */
  hideSync?: boolean;
}) {
  const onAir = canPublish && micStatus === "live";
  // other people currently on air (guests/co-hosts) — shown so listeners can
  // tell who the second voice is (audit 2026-07-02)
  const guestNames = speakers
    .filter((s) => !s.isCommentator && s.name !== "you")
    .map((s) => s.name)
    .join(", ");
  // mobile audio transport: collapsed by default (founder 2026-08-05: start
  // minimal, just play + a small score; tap to expand for sync). Auto-expands
  // when the listener is elevated to call in (effect below). Session-local.
  const [expanded, setExpanded] = useState(false);
  // Radio: native HLS where the browser decodes it in a plain <audio> element
  // (Safari/iOS), hls.js over MediaSource everywhere else (Chrome/Android/
  // Firefox - added 2026-08-21, which is what makes radio and background
  // listening real outside Safari). The toggle appears wherever either works.
  const [hlsSupported, setHlsSupported] = useState(false);
  useEffect(() => {
    try {
      setHlsSupported(
        !!new Audio().canPlayType("application/vnd.apple.mpegurl") ||
          typeof MediaSource !== "undefined",
      );
    } catch {}
  }, []);

  const statusLine = ended
    ? "Show has ended"
    : radioActive
      ? "Radio mode · a few seconds behind live"
      : listenStatus === "live"
        ? "Live commentary"
        : listenStatus === "connecting"
          ? "Connecting…"
          : listenStatus === "error"
            ? "Couldn't connect · tap to retry"
            : live
              ? "Tap to listen"
              : "Waiting for the show to start";

  // Auto-expand the transport when the commentator elevates this listener
  // (canPublish flips true) so the "Go on air" CTA is never hidden behind a
  // collapsed strip (audit 2026-07-02). Also fires when they leave air, which
  // correctly restores the full transport.
  useEffect(() => {
    if (canPublish && micStatus !== "live") setExpanded(true);
  }, [canPublish, micStatus]);

  if (onAir) {
    // FR-4.3: transformed ON AIR bar. On mobile the desktop match bar is
    // hidden, so keep a slim score + clock line above it — an on-air caller
    // still needs the scoreline they're talking about (audit 2026-07-02).
    return (
      <div>
        {!discussion && (
          <div className="flex items-center justify-center gap-2.5 border-b border-line bg-canvas px-3 py-1.5 lg:hidden">
            <span className="display text-[14px] tracking-[0.03em]">{abbr3(home)}</span>
            <span className="text-[14px] font-bold tabular-nums">
              <ScorePair home={homeScore} away={awayScore} />
            </span>
            <span className="display text-[14px] tracking-[0.03em]">{abbr3(away)}</span>
            {clock && (
              <span className="font-mono text-[11px] text-secondary tabular-nums">
                {clock}
              </span>
            )}
          </div>
        )}
        <div className="flex items-center gap-3 border-2 border-red bg-canvas px-4 py-2 lg:py-2.5">
        <span className="flex shrink-0 items-center gap-1.5 bg-red-fill px-2 py-1 font-mono text-xs font-bold tracking-[0.08em] text-on-red lg:px-3 lg:py-1.5 lg:text-[13px]">
          <span className="h-1.5 w-1.5 animate-live-pulse rounded-full bg-on-red" />
          ON AIR
        </span>
        <p className="min-w-0 flex-1 truncate text-sm lg:text-[15.5px]">
          The room hears you{micMuted ? " (muted)" : ""}.
        </p>
        <button
          type="button"
          onClick={onToggleMute}
          className="h-11 shrink-0 border border-line px-3 text-sm font-semibold hover:bg-raised lg:h-12 lg:px-4 lg:text-[15px]"
        >
          {micMuted ? "Unmute" : "Mute"}
        </button>
        <button
          type="button"
          onClick={onLeaveAir}
          className="h-11 shrink-0 bg-red-fill px-5 text-sm font-bold text-on-red lg:h-12 lg:px-6 lg:text-[15px]"
        >
          Leave Air
        </button>
        </div>
      </div>
    );
  }

  const playButton = radioActive ? (
    <button
      type="button"
      aria-label="Stop radio"
      onClick={() => onRadioToggle(false)}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-fill text-on-red"
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 fill-current">
        <rect x="3" y="3" width="4" height="10" rx="1" />
        <rect x="9" y="3" width="4" height="10" rx="1" />
      </svg>
    </button>
  ) : (
    <PlayStopButton status={listenStatus} onStart={onStart} onStop={onStop} ended={ended} />
  );

  // expired shows point listeners at the next ones (founder 2026-09-23); a
  // plain <a> like the Leave link, so the room tears down on the way out
  const rsvpLabel = "RSVP for future matches";

  // An accepted caller goes on air INSTANTLY — no "Go on air" step (founder
  // 2026-08-05). Three states remain:
  //  - mic failed (e.g. permission denied) -> retry, so it's never a dead end
  //  - auto-start in flight -> progress only
  //  - publish rights but no auto-start this session (they reloaded while
  //    accepted) -> an explicit tap, because silently opening someone's mic on
  //    page load would be a hot-mic surprise
  const goOnAir =
    canPublish && micStatus !== "live" ? (
      micError ? (
        <div className="flex shrink-0 flex-col gap-1">
          <button
            type="button"
            onClick={onGoOnAir}
            className="btn-grad-red h-11 shrink-0 px-4 text-sm font-bold lg:h-12 lg:px-5 lg:text-[15px]"
          >
            Tap to go on air
          </button>
          <p className="max-w-[240px] text-[11px] leading-snug text-red lg:text-[12.5px]">
            {micError}
          </p>
        </div>
      ) : micStatus === "starting" || autoOnAir ? (
        <span className="flex shrink-0 items-center gap-2 border border-red px-3 py-2 text-sm font-bold text-red lg:text-[15px]">
          <span
            aria-hidden="true"
            className="h-2 w-2 animate-live-pulse rounded-full bg-red-fill"
          />
          Putting you on air…
        </span>
      ) : (
        <button
          type="button"
          onClick={onGoOnAir}
          className="btn-grad-red h-11 shrink-0 px-4 text-sm font-bold lg:h-12 lg:px-5 lg:text-[15px]"
        >
          Go on air
        </button>
      )
    ) : null;

  const liveBadge =
    live && !techDifficulties ? (
      <span className="flex shrink-0 items-center gap-1.5 bg-red-fill px-2 py-1 font-mono text-xs font-bold tracking-[0.08em] text-on-red lg:px-3 lg:py-1.5 lg:text-[13px]">
        <span className="h-1.5 w-1.5 animate-live-pulse rounded-full bg-on-red" />
        LIVE
      </span>
    ) : null;

  const radioToggle = (
    <RadioToggle available={radioUrl !== null && live} active={radioActive} onToggle={onRadioToggle} />
  );

  const sync = (
    <SyncControls
      syncRequested={syncRequested}
      syncEffective={syncEffective}
      syncSupported={syncSupported}
      radioActive={radioActive}
      listenStatus={listenStatus}
      onSyncAdjust={onSyncAdjust}
      onOpenSync={onOpenSync}
    />
  );

  return (
    <>
      {/* DESKTOP: full inline bar */}
      <div className="hidden flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 lg:flex">
        {playButton}
        {breakNotice ? (
          <BackShortlyCard />
        ) : techDifficulties && !radioActive ? (
          <TechDifficultiesCard since={techSince} />
        ) : (
          /* on-air card (Cloud Design, founder 2026-07-02): who's speaking —
             host avatar with a red ring, HOST badge, EQ while playing, and the
             on-air guests/co-hosts on the second line */
          <div className="flex min-w-0 shrink-0 items-center gap-3 border border-line bg-canvas py-2 pr-4 pl-2">
            <Avatar
              name={commentator}
              size={40}
              className="border-2 border-red"
            />
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-[15.5px] font-extrabold">
                <span className="truncate">{commentator}</span>
                <span className="shrink-0 border border-red px-1.5 py-0.5 font-mono text-[10px] tracking-[0.1em] text-red uppercase">
                  Host
                </span>
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-secondary">
                {listenStatus === "live" && !radioActive && <EqTicks h={11} />}
                <span className="truncate">
                  {guestNames ? `${guestNames} · on air` : statusLine}
                </span>
              </p>
            </div>
          </div>
        )}
        {/* same box as the host card beside it; stretches to the bar's row so
            the two boxes always share a height */}
        {ended && (
          <a
            href="/matches"
            className="flex shrink-0 items-center gap-2.5 self-stretch border border-line bg-canvas px-4 py-2 transition-colors hover:bg-raised"
          >
            <span className="text-[15.5px] font-extrabold">
              {rsvpLabel}
            </span>
            <span aria-hidden="true" className="text-[15.5px]">
              →
            </span>
          </a>
        )}
        {/* the decorative waveform is gone (founder 2026-09-22: it read as a
            scrolling bar) - the dock's center is quiet space */}
        <div className="min-w-0 flex-1" />
        {goOnAir}
        {liveBadge}
        {hlsSupported && radioToggle}
        {!hideSync && sync}
        <VolumeSlider volume={volume} onChange={onVolumeChange} className="w-28 shrink-0 lg:w-44" />
      </div>

      {/* MOBILE: sync transport (Cloud Design) — a rich expanded state (score,
          host card, sync, radio + volume) that collapses to a slim always-on
          strip. Pure reslot: every engine callback is the same one the old
          drawer used. */}
      <div className="lg:hidden">
        {expanded ? (
          <div className="border-b border-line bg-canvas px-4 pt-3 pb-3.5">
            {/* leave · LIVE · collapse — the bottom hint ALSO collapses
                (founder 2026-07-02: both affordances) */}
            <div className="mb-3 flex items-center justify-between">
              <a
                href={leaveHref}
                className="flex items-center gap-1 text-[12.5px] font-bold text-secondary"
              >
                <span aria-hidden="true" className="text-[15px] leading-none">
                  ‹
                </span>
                Leave
              </a>
              {live && !techDifficulties && (
                <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-[0.06em] text-red">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 animate-fcpulse rounded-full bg-red-fill"
                  />
                  LIVE
                </span>
              )}
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-expanded={true}
                aria-label="Collapse audio controls"
                className="flex h-[30px] items-center gap-1.5 border border-line px-2.5 text-secondary"
              >
                <span className="animate-fcpulse font-mono text-[10px] font-bold tracking-[0.04em] text-red uppercase">
                  Shrink
                </span>
                <span aria-hidden="true" className="text-xs leading-none">
                  ▲
                </span>
              </button>
            </div>

            {/* score (left) · YOUR game clock (right) — the clock is the
                commentator's clock minus this listener's sync delay, so it
                should read the same as their telly once synced (founder
                2026-07-02). Team codes on the display face; every ticking
                digit stays body-font tabular-nums. */}
            {!discussion && (
            <div className="mb-3 grid grid-cols-2 items-center">
              <div className="flex items-center justify-center gap-2.5 border-r border-line">
                <span className="display text-[17px] tracking-[0.03em]">{abbr3(home)}</span>
                <span className="text-[28px] leading-none font-bold whitespace-nowrap tabular-nums">
                  <ScorePair home={homeScore} away={awayScore} spaced />
                </span>
                <span className="display text-[17px] tracking-[0.03em]">{abbr3(away)}</span>
              </div>
              <div className="flex flex-col items-center justify-center">
                {/* an ended show reads FULL TIME, the design system's word for
                    a wrapped room (components/ClockState.tsx) */}
                <span
                  className={`text-[28px] leading-none font-bold tabular-nums ${
                    clock || ended ? "" : "text-secondary"
                  }`}
                >
                  {ended ? "FT" : (clock ?? "--:--")}
                </span>
                <span className="mt-1 font-mono text-[9px] tracking-[0.08em] text-secondary uppercase">
                  {ended
                    ? "Full time"
                    : clock
                    ? syncRequested > 0
                      ? `In step · −${
                          Number.isInteger(syncRequested)
                            ? syncRequested.toFixed(0)
                            : syncRequested.toFixed(1)
                        }s`
                      : "Match clock"
                    : "Clock not started"}
                </span>
              </div>
            </div>
            )}

            {/* play + host card (tech difficulties swaps in) */}
            {breakNotice ? (
              <div className="mb-3 flex items-center gap-2.5">
                {playButton}
                <BackShortlyCard />
              </div>
            ) : techDifficulties && !radioActive ? (
              <div className="mb-3 flex items-center gap-2.5">
                {playButton}
                <TechDifficultiesCard since={techSince} />
              </div>
            ) : (
              <div className="mb-3 flex items-center gap-2.5 border border-line bg-canvas px-3 py-2">
                {playButton}
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-[13px] font-extrabold">
                    <span className="truncate">{commentator}</span>
                    <span className="shrink-0 border border-red px-1 py-0.5 font-mono text-[8px] tracking-[0.1em] text-red uppercase">
                      Host
                    </span>
                  </p>
                  <p className="truncate font-mono text-[9px] text-secondary">{statusLine}</p>
                </div>
                {listenStatus === "live" && !radioActive && <EqTicks />}
              </div>
            )}

            {ended && (
              <a
                href="/matches"
                className="mb-3 flex items-center justify-center gap-2 border border-line bg-canvas px-3 py-2.5 text-[13px] font-extrabold transition-colors hover:bg-raised"
              >
                {rsvpLabel}
                <span aria-hidden="true">→</span>
              </a>
            )}

            {goOnAir && <div className="mb-3 flex">{goOnAir}</div>}

            {/* sync transport (a discussion room has no match to sync to) */}
            {!radioActive && syncSupported && !discussion && !hideSync && (
              <SyncControls
                syncRequested={syncRequested}
                syncEffective={syncEffective}
                syncSupported={syncSupported}
                radioActive={radioActive}
                listenStatus={listenStatus}
                onSyncAdjust={onSyncAdjust}
                onOpenSync={onOpenSync}
                className="w-full"
              />
            )}

            {/* radio + volume (kept from the old drawer — nothing lost) */}
            <div className="mt-3 flex items-center gap-3">
              {radioUrl !== null && live && hlsSupported && radioToggle}
              <VolumeSlider
                volume={volume}
                onChange={onVolumeChange}
                className="min-w-0 flex-1"
              />
            </div>

            <button
              type="button"
              onClick={() => setExpanded(false)}
              aria-expanded={true}
              aria-label="Collapse audio controls"
              className="mt-2.5 w-full py-1 text-center font-mono text-[9.5px] tracking-[0.03em] text-secondary transition-colors hover:text-primary"
            >
              {discussion || hideSync
                ? "Tap here to collapse the controls."
                : "Tap Sync now when your screen matches the match clock. Click here to collapse."}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 border-b border-line bg-canvas px-3 py-2">
            <a
              href={leaveHref}
              aria-label="Leave room"
              className="shrink-0 px-1 text-base leading-none text-secondary"
            >
              ‹
            </a>
            {playButton}
            {goOnAir}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              aria-expanded={false}
              aria-label="Expand audio controls"
              className="flex h-11 min-w-0 flex-1 items-center gap-2.5 text-left"
            >
              {live && !techDifficulties && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 animate-fcpulse rounded-full bg-red-fill"
                />
              )}
              {!discussion && (
                <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                  <span className="display text-[15px] tracking-[0.03em]">
                    {abbr3(home)}
                  </span>
                  <span className="text-[15px] font-bold tabular-nums">
                    <ScorePair home={homeScore} away={awayScore} />
                  </span>
                  <span className="display text-[15px] tracking-[0.03em]">
                    {abbr3(away)}
                  </span>
                </span>
              )}
              {(listenStatus === "live" || radioActive) && !techDifficulties && (
                <EqTicks h={11} />
              )}
              {/* honest state label: tech trouble + radio + unsupported sync all
                  read differently — no fake "Synced" claims (audit 2026-07-02) */}
              <span
                className={`ml-auto min-w-0 truncate text-right font-mono text-[9px] tracking-[0.05em] uppercase ${
                  techDifficulties && !radioActive && !breakNotice ? "text-red" : "text-secondary"
                }`}
              >
                {ended
                  ? "Show has ended ▼"
                  : breakNotice
                  ? "Back shortly ▼"
                  : techDifficulties && !radioActive
                  ? "Tech difficulties ▼"
                  : radioActive
                    ? "Radio playing ▼"
                    : listenStatus === "live"
                      ? syncSupported
                        ? syncRequested > 0
                          ? "In step · tap to nudge ▼"
                          : "Live · tap to sync ▼"
                        : "Live ▼"
                      : listenStatus === "error"
                        ? "Audio issue · expand ▼"
                        : "Tap for audio ▼"}
              </span>
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Mic controls for the commentator bar: start/stop, mute, self-delay. */
export function MicControls({
  micStatus,
  micMuted,
  micError,
  micNotice,
  selfDelay,
  onStart,
  onStop,
  onToggleMute,
  onDelayChange,
}: {
  micStatus: MicStatus;
  micMuted: boolean;
  /** one line when self-delay had to be dropped (the browser's audio engine
   *  would not start, so the raw mic went out instead) */
  micNotice?: string | null;
  /** why the mic didn't start. Without this the host's button just flips back to
   *  "Start mic" and Start Broadcast stays disabled with no stated reason — the
   *  one person whose failure blocks the show flying blind (review 2026-08-05) */
  micError?: string | null;
  selfDelay: number;
  onStart: () => void;
  onStop: () => void;
  onToggleMute: () => void;
  onDelayChange: (s: number) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      {micStatus === "live" ? (
        <>
          <span className="flex items-center gap-1.5 text-xs font-bold text-green">
            <span className="h-2 w-2 animate-live-pulse rounded-full bg-green" />
            MIC LIVE
          </span>
          <button
            type="button"
            onClick={onToggleMute}
            className={`h-9 border px-2.5 text-xs font-semibold ${micMuted ? "border-red text-red" : "border-line text-secondary hover:text-primary"}`}
          >
            {micMuted ? "Muted" : "Mute"}
          </button>
          <button
            type="button"
            onClick={onStop}
            className="h-9 border border-line px-2.5 text-xs font-semibold text-secondary hover:text-primary"
          >
            Mic off
          </button>
        </>
      ) : (
        <span className="flex flex-col gap-1">
          <button
            type="button"
            onClick={onStart}
            disabled={micStatus === "starting"}
            className={`h-11 border px-4 text-sm font-bold text-primary hover:bg-raised disabled:opacity-60 ${
              micError ? "border-red" : "border-line"
            }`}
          >
            {micStatus === "starting"
              ? "Starting…"
              : micError
                ? "Retry mic"
                : "Start mic"}
          </button>
          {micError && (
            <p role="alert" className="max-w-[260px] text-[11px] leading-snug text-red">
              {micError}
            </p>
          )}
        </span>
      )}
      <label className="flex items-center gap-1 text-xs text-secondary">
        Delay
        <select
          value={selfDelay}
          onChange={(e) => onDelayChange(Number(e.target.value))}
          aria-label="Self-delay in seconds"
          className="h-9 border border-line bg-canvas px-1 text-xs tabular-nums"
        >
          <option value={0}>Off</option>
          {[1, 2, 3, 4, 5].map((s) => (
            <option key={s} value={s}>
              {s}s
            </option>
          ))}
        </select>
      </label>
      {micNotice && (
        <p role="status" className="max-w-[260px] text-[11px] leading-snug text-red">
          {micNotice}
        </p>
      )}
    </div>
  );
}

/**
 * Host-only "are they actually hearing me" banners (2026-12-05, after the 29
 * Nov show recorded 2h49m of digital silence while every light was green).
 * Two independent checks, because they fail in different places:
 *  - mic: the LiveKit server has heard nobody on air for 21s while the host's
 *    mic is live, unmuted and sending digital silence (computed in
 *    useRoomAudio, passed in here);
 *  - recorder: the newest ~30 radio segments, measured server-side with ffmpeg
 *    every 60s. Silent twice in a row, or no new segment for 30s, is shown.
 */
const RECORDER_POLL_MS = 60_000;
const RECORDER_STALL_SECONDS = 30;

export function HostAudioAlerts({
  roomId,
  hostSilent,
  onRestartMic,
  micLiveUnmuted,
  recorderActive,
}: {
  roomId: string;
  hostSilent: boolean;
  onRestartMic: () => Promise<void> | void;
  /** silent-recording warnings only mean something while the host is talking */
  micLiveUnmuted: boolean;
  /** the room is in a recording state and the egress has started */
  recorderActive: boolean;
}) {
  const [restarting, setRestarting] = useState(false);
  const [recorder, setRecorder] = useState<"ok" | "silent" | "stalled">("ok");
  const micLiveRef = useRef(micLiveUnmuted);
  useEffect(() => {
    micLiveRef.current = micLiveUnmuted;
  }, [micLiveUnmuted]);

  useEffect(() => {
    if (!recorderActive) {
      setRecorder("ok");
      return;
    }
    let cancelled = false;
    let silentStreak = 0;
    let emptyStreak = 0;
    let shown: "ok" | "silent" | "stalled" = "ok";
    const show = (next: "ok" | "silent" | "stalled", props?: Record<string, unknown>) => {
      if (next === shown) return;
      shown = next;
      setRecorder(next);
      if (next !== "ok") track(`recorder_${next}`, { roomId, props });
    };
    async function check() {
      const res = await fetch(`/api/recordings/recorder-check?room=${roomId}`, {
        signal: AbortSignal.timeout(45_000),
      }).catch(() => null);
      if (cancelled || !res?.ok) return; // a failed check says nothing either way
      const body = (await res.json().catch(() => null)) as {
        segments: number;
        silent: boolean | null;
        level: number | null;
        newestAgeSeconds: number | null;
      } | null;
      if (cancelled || !body) return;
      // nothing uploaded yet: the egress needs a moment after Start Broadcast,
      // so only a second empty check in a row counts as stalled
      if (body.segments === 0) {
        emptyStreak += 1;
        if (emptyStreak >= 2) show("stalled", { segments: 0 });
        return;
      }
      emptyStreak = 0;
      if ((body.newestAgeSeconds ?? 0) > RECORDER_STALL_SECONDS) {
        show("stalled", { newestAgeSeconds: body.newestAgeSeconds });
        return;
      }
      // a muted host is SUPPOSED to record silence: judge only while talking
      if (body.silent && micLiveRef.current) silentStreak += 1;
      else silentStreak = 0;
      if (silentStreak >= 2) show("silent", { level: body.level });
      else show("ok");
    }
    void check();
    const id = setInterval(() => void check(), RECORDER_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [roomId, recorderActive]);

  if (!hostSilent && recorder === "ok") return null;

  return (
    // lg:pr-44 keeps both banners clear of the floating "Report a bug" button,
    // which is pinned bottom-right on desktop exactly where the banner's right
    // end lands once it grows the dock (founder 2026-12-05). Mobile docks this
    // bar at the TOP of the screen, so it never meets that button.
    <div className="flex w-full flex-col gap-2 lg:pr-44">
      {hostSilent && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 border-2 border-red bg-red-fill px-4 py-3 text-on-red"
        >
          <p className="min-w-0 flex-1 text-base font-bold lg:text-lg">
            Listeners can&apos;t hear you. Your mic is sending silence.
          </p>
          <button
            type="button"
            disabled={restarting}
            onClick={async () => {
              setRestarting(true);
              try {
                await onRestartMic();
              } finally {
                setRestarting(false);
              }
            }}
            className="h-11 shrink-0 border-2 border-on-red px-5 text-sm font-bold disabled:opacity-60"
          >
            {restarting ? "Restarting…" : "Restart mic"}
          </button>
        </div>
      )}
      {recorder !== "ok" && (
        <div role="alert" className="border-2 border-red bg-canvas px-4 py-3 text-red">
          <p className="text-base font-bold lg:text-lg">
            {recorder === "stalled" ? "The recorder has stalled." : "The recording is silent."}
          </p>
        </div>
      )}
    </div>
  );
}

/** On-air guest chips (commentator bar, FR-4.3): who is LIVE with the host, and
 *  the controls over them — Mute (reversible) and ✕ End call (always neutral).
 *  ⚑ opens flag/block actions for problem callers. */
export function SpeakerChips({
  speakers,
  roomId,
  hostIds,
  onEndCall,
}: {
  speakers: Speaker[];
  roomId: string;
  /** accepted host user ids — co-hosts are colleagues, not end-able guests */
  hostIds?: string[];
  onEndCall: (identity: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  // hostIds covers co-hosts: isCommentator only knows the room CREATOR, so a
  // co-host was rendering as an end-able guest chip (audit 2026-08-05)
  const guests = speakers.filter(
    (s) => !s.isCommentator && s.name !== "you" && !hostIds?.includes(s.identity),
  );
  if (guests.length === 0) return null;

  // muted comes from LiveKit via Speaker.muted — never from local button state,
  // which went stale the moment the caller muted themselves or the host reloaded
  async function toggleMute(identity: string, currentlyMuted: boolean) {
    setBusy(identity);
    await fetch("/api/talk/mute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId, userId: identity, muted: !currentlyMuted }),
    }).catch(() => null);
    setBusy(null);
    // no optimistic write: the LiveKit mute event refreshes Speaker.muted
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {guests.map((s) => (
        <span
          key={s.identity}
          className="flex items-center gap-1.5 border border-red bg-canvas px-2.5 py-1 text-xs font-semibold"
        >
          <span className="h-1.5 w-1.5 animate-live-pulse rounded-full bg-red-fill" aria-hidden="true" />
          <span className="font-mono text-[9px] tracking-[0.08em] text-red uppercase">
            Live
          </span>
          {s.name}
          <CallerActions userId={s.identity} username={s.name} roomId={roomId} />
          <button
            type="button"
            disabled={busy === s.identity}
            aria-label={`${s.muted ? "Unmute" : "Mute"} ${s.name}`}
            title={s.muted ? "Unmute this caller" : "Mute this caller"}
            onClick={() => void toggleMute(s.identity, s.muted)}
            className={`border px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-60 ${
              s.muted
                ? "border-red text-red"
                : "border-line text-secondary hover:text-primary"
            }`}
          >
            {s.muted ? "Muted" : "Mute"}
          </button>
          <button
            type="button"
            aria-label={`End ${s.name}'s call`}
            title="End call (no effect on their account)"
            onClick={() => onEndCall(s.identity)}
            className="px-1 text-secondary hover:text-red"
          >
            ✕
          </button>
        </span>
      ))}
    </div>
  );
}
