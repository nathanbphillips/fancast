"use client";

import { useEffect, useRef, useState } from "react";
import { pruneLog, valueAt, type Stamped } from "@/lib/syncDelay";

/**
 * `value` as it stood `delaySeconds` ago. With no delay it is the value
 * itself, in the same render.
 *
 * Returns null while nothing is old enough to show yet: after a reload with a
 * saved delay we cannot know how long ago the first payload's goals went in,
 * so it waits out the delay once. A value already on screen when the delay is
 * raised stays there instead.
 */
export function useDelayed<T>(value: T | null, delaySeconds: number): T | null {
  const logRef = useRef<Stamped<T>[]>([]);
  const [held, setHeld] = useState<T | null>(null);

  useEffect(() => {
    if (value === null) return;
    const now = Date.now();
    logRef.current = pruneLog([...logRef.current, { at: now, value }], now);
  }, [value]);

  useEffect(() => {
    if (delaySeconds <= 0) {
      setHeld(value);
      return;
    }
    const tick = () => {
      const hit = valueAt(logRef.current, Date.now() - delaySeconds * 1000);
      if (hit) setHeld(hit.value);
    };
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [value, delaySeconds]);

  return delaySeconds <= 0 ? value : held;
}
