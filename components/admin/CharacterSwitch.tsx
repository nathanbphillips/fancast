"use client";

import { useState } from "react";
import { useToast } from "@/components/Toast";

/** On/off switch for one room character (FR-27.12, /admin/characters).
 *  Optimistic, rolls back with a toast on failure. */
export function CharacterSwitch({
  userId,
  username,
  initialActive,
}: {
  userId: string;
  username: string;
  initialActive: boolean;
}) {
  const [active, setActive] = useState(initialActive);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function toggle() {
    const next = !active;
    setActive(next);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/characters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, active: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setActive(!next);
      toast(`Couldn't switch ${username} ${next ? "on" : "off"}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={active}
      aria-label={`${username} ${active ? "on" : "off"}`}
      disabled={busy}
      onClick={() => void toggle()}
      className={`min-w-16 border-2 px-3 py-1.5 font-mono text-xs font-bold tracking-[0.08em] disabled:opacity-60 ${
        active
          ? "border-red bg-red-fill text-on-red"
          : "border-line text-secondary hover:bg-raised"
      }`}
    >
      {active ? "ON" : "OFF"}
    </button>
  );
}
