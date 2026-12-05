"use client";

import { useState } from "react";
import type { RoomState, TalkRequest } from "@/lib/db/types";
import { CallerActions } from "./CallerActions";

/**
 * Commentator command strip (docs/DESIGN.md: ~70-80px desktop bar).
 * Left: room status. Center: pending talk-request cards with
 * Accept/Dismiss (FR-4.2). Right: the state-machine button.
 * Phase 5 adds mic controls, self-delay, and speaker chips.
 */

const LIVE_STATES: RoomState[] = [
  "pregame",
  "live_1h",
  "halftime",
  "live_2h",
  "extra_time",
  "postgame",
];

const STATUS_LABEL: Partial<Record<RoomState, string>> = {
  waiting: "Waiting room open",
  pregame: "On air - pre-game",
  live_1h: "On air - first half",
  halftime: "On air - halftime",
  live_2h: "On air - second half",
  extra_time: "On air - extra time",
  postgame: "On air - post-game",
  wrapped: "Show ended",
};

/** ISO -> value for <input type="datetime-local"> in the local timezone. */
function toLocalInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CommentatorBar({
  roomId,
  state,
  requests,
  onRequestHandled,
  broadcastStart,
  chatOpen,
  linksOpen,
  micControls,
  speakerChips,
  clockControls,
  recordingControls,
  roster,
  alerts,
  startDisabled = false,
}: {
  /** full-width "listeners can't hear you" / recorder banners, shown first */
  alerts?: React.ReactNode;
  roomId: string;
  state: RoomState;
  requests: TalkRequest[];
  onRequestHandled: (id: string, status: "accepted" | "dismissed") => void;
  broadcastStart: string | null;
  chatOpen: boolean;
  linksOpen: boolean;
  /** Phase 5 audio slots */
  micControls?: React.ReactNode;
  speakerChips?: React.ReactNode;
  /** Phase 6 clock controls slot */
  clockControls?: React.ReactNode;
  /** pause / resume the recording (founder 2026-08-22); hidden outside recording states */
  recordingControls?: React.ReactNode;
  /** host-only "who's here" roster popover (founder 2026-08-05) */
  roster?: React.ReactNode;
  /** FR-3.3: Start Broadcast requires a live mic */
  startDisabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyReqId, setBusyReqId] = useState<string | null>(null);
  const [startDraft, setStartDraft] = useState(() =>
    toLocalInputValue(broadcastStart),
  );
  const [startStatus, setStartStatus] = useState<"idle" | "saved" | "error">(
    "idle",
  );
  const [startError, setStartError] = useState<string | null>(null);

  /** Commit the drafted start time (explicit action — never on keystroke). */
  async function saveBroadcastStart(value: string | null) {
    setStartError(null);
    setStartStatus("idle");
    if (value) {
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        setStartError("That doesn't look like a valid time.");
        setStartStatus("error");
        return;
      }
      if (parsed.getTime() < Date.now()) {
        setStartError("That time is in the past - pick a future time.");
        setStartStatus("error");
        return;
      }
    }
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set_broadcast_start",
        roomId,
        broadcastStart: value ? new Date(value).toISOString() : null,
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setStartError(body.error ?? "Couldn't set the start time.");
      setStartStatus("error");
      return;
    }
    if (!value) setStartDraft("");
    setStartStatus("saved");
    setTimeout(() => setStartStatus("idle"), 2500);
  }

  async function toggleFeature(feature: "chatOpen" | "linksOpen", next: boolean) {
    setError(null);
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "set_features", roomId, [feature]: next }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Couldn't update that.");
    }
    // the control-channel `features` event updates every client incl. us
  }

  async function transition(action: "start" | "end") {
    setBusy(true);
    setError(null);
    // .catch, matching handleRequest below: without it a network-level
    // rejection (the wifi blipping at the ground) throws past setBusy(false)
    // and leaves Start Broadcast greyed out for good, with no explanation, at
    // the exact moment it matters most.
    const res = await fetch("/api/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, roomId }),
    }).catch(() => null);
    setBusy(false);
    setConfirmEnd(false);
    if (!res) {
      setError("Couldn't reach the server. Check your connection and try again.");
      return;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Something went wrong.");
    }
    // success needs no local update — the control channel event lands on
    // every client including this one
  }

  async function handleRequest(id: string, status: "accepted" | "dismissed") {
    setBusyReqId(id);
    setError(null);
    const res = await fetch("/api/talk", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: id, status }),
    }).catch(() => null);
    setBusyReqId(null);
    if (res && res.ok) {
      // the server's talk_update event also clears the card; drop it now too
      onRequestHandled(id, status);
    } else {
      const body = res ? await res.json().catch(() => ({})) : {};
      setError(body.error ?? "Couldn't handle that request. Try again.");
    }
  }

  const live = LIVE_STATES.includes(state);

  return (
    <div className="flex min-h-[70px] flex-wrap items-center gap-3 px-4 py-2">
      {alerts}
      <div className="shrink-0">
        <p className="font-mono text-[11px] font-bold tracking-[0.1em] text-secondary uppercase lg:text-[12.5px]">
          Status
        </p>
        <p className="flex items-center gap-2 text-sm font-semibold lg:text-[16px]">
          <span className="font-display text-red uppercase">Commentator</span>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold tracking-wide text-green uppercase lg:text-[12.5px]">
            <span className="h-1.5 w-1.5 rounded-full bg-green" />
            Connected
          </span>
        </p>
        <p className="text-xs text-secondary lg:text-[13.5px]">{STATUS_LABEL[state] ?? state}</p>
        {error && <p className="text-xs text-red">{error}</p>}
      </div>

      {/* center zone: on-air guests, waiting-room setup, then pending talk
          requests. The live guest pill sits HERE — the same place their request
          card was, next to the host's own status — rather than out on the right
          past the clock and mic controls (founder 2026-08-05). */}
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
        {speakerChips}
        {state === "waiting" && (
          <>
            <div className="flex shrink-0 items-center gap-2 border border-line bg-canvas px-3 py-1.5 text-xs">
              <label className="flex items-center gap-2">
                <span className="font-semibold text-secondary">Start time</span>
                <input
                  type="datetime-local"
                  value={startDraft}
                  min={toLocalInputValue(new Date().toISOString())}
                  onChange={(e) => setStartDraft(e.target.value)}
                  aria-label="Planned broadcast start time"
                  className="h-8 border border-line bg-canvas px-2 text-xs tabular-nums"
                />
              </label>
              <button
                type="button"
                disabled={!startDraft}
                onClick={() => saveBroadcastStart(startDraft)}
                className="h-8 bg-red-fill px-2.5 font-bold text-on-red disabled:opacity-60"
              >
                Set
              </button>
              {broadcastStart && (
                <button
                  type="button"
                  onClick={() => saveBroadcastStart(null)}
                  className="h-8 border border-line px-2 text-secondary hover:text-primary"
                >
                  Clear
                </button>
              )}
              {startStatus === "saved" && (
                <span className="font-semibold text-green">✓ set</span>
              )}
              {startStatus === "error" && startError && (
                <span role="alert" className="max-w-[200px] text-red">
                  {startError}
                </span>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={chatOpen}
              onClick={() => toggleFeature("chatOpen", !chatOpen)}
              className={`flex h-9 shrink-0 items-center gap-1.5 border px-3 text-xs font-semibold ${
                chatOpen
                  ? "border-green text-green"
                  : "border-line bg-canvas text-secondary hover:text-primary"
              }`}
            >
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${chatOpen ? "bg-green" : "bg-line"}`} />
              Chat {chatOpen ? "open" : "closed"}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={linksOpen}
              onClick={() => toggleFeature("linksOpen", !linksOpen)}
              className={`flex h-9 shrink-0 items-center gap-1.5 border px-3 text-xs font-semibold ${
                linksOpen
                  ? "border-green text-green"
                  : "border-line bg-canvas text-secondary hover:text-primary"
              }`}
            >
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${linksOpen ? "bg-green" : "bg-line"}`} />
              Links {linksOpen ? "open" : "closed"}
            </button>
          </>
        )}
        {live &&
          requests.map((r) => (
            <div
              key={r.id}
              className="flex shrink-0 items-center gap-2 border border-line bg-canvas px-3 py-1.5"
            >
              <div className="max-w-[200px]">
                <p className="truncate text-xs font-semibold lg:text-[13.5px]">
                  {r.author?.username}
                  {(r.caller_flags?.count ?? 0) > 0 && (
                    <span
                      className="ml-1.5 bg-red-fill px-1 py-0.5 text-[10px] font-bold text-on-red"
                      title={r.caller_flags!.notes
                        .map((n) => `${n.by}: ${n.note ?? "(no note)"}`)
                        .join("\n")}
                    >
                      ⚑ {r.caller_flags!.count}
                    </span>
                  )}
                </p>
                <p className="truncate text-xs text-secondary lg:text-[13px]">{r.topic}</p>
                {(r.caller_flags?.count ?? 0) > 0 && r.caller_flags!.notes[0] && (
                  <p className="truncate text-[10px] text-red">
                    “{r.caller_flags!.notes[0].note ?? "flagged"}” ·{" "}
                    {r.caller_flags!.notes[0].by}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={busyReqId === r.id}
                onClick={() => handleRequest(r.id, "accepted")}
                className="h-9 bg-green px-2.5 text-xs font-bold text-canvas disabled:opacity-60 lg:h-10 lg:px-3 lg:text-[13.5px]"
              >
                Accept
              </button>
              <button
                type="button"
                disabled={busyReqId === r.id}
                onClick={() => handleRequest(r.id, "dismissed")}
                aria-label={`Dismiss request from ${r.author?.username}`}
                className="h-9 border border-line px-2.5 text-xs font-semibold text-secondary hover:text-primary disabled:opacity-60 lg:h-10 lg:px-3 lg:text-[13.5px]"
              >
                Dismiss
              </button>
              <CallerActions
                userId={r.user_id}
                username={r.author?.username ?? "caller"}
                roomId={roomId}
              />
            </div>
          ))}
      </div>

      {clockControls}
      {recordingControls}
      {micControls}
      {roster}

      <div className="shrink-0">
        {state === "waiting" && (
          <button
            type="button"
            disabled={busy || startDisabled}
            onClick={() => transition("start")}
            title={
              startDisabled
                ? "Start your mic first - the broadcast needs a live mic (FR-3.3)"
                : "Opens chat, links, and questions for everyone"
            }
            className="h-11 bg-red-fill px-5 text-sm font-bold text-on-red disabled:opacity-60 lg:h-12 lg:px-6 lg:text-[15px]"
          >
            Start Broadcast
          </button>
        )}
        {live &&
          (confirmEnd ? (
            <span className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => transition("end")}
                className="h-11 bg-red-fill px-4 text-sm font-bold text-on-red disabled:opacity-60 lg:h-12 lg:px-5 lg:text-[15px]"
              >
                Confirm end
              </button>
              <button
                type="button"
                onClick={() => setConfirmEnd(false)}
                className="h-11 border border-line px-3 text-sm lg:h-12 lg:px-4 lg:text-[15px]"
              >
                Keep going
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmEnd(true)}
              className="h-11 border border-line px-5 text-sm font-semibold hover:bg-raised lg:h-12 lg:px-6 lg:text-[15px]"
            >
              End Broadcast
            </button>
          ))}
      </div>
    </div>
  );
}
