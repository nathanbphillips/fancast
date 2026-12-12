/**
 * Is a published mic dead, or is the person just quiet? (A4, 2026-12-12)
 *
 * The LiveKit server only reports someone as "speaking" above roughly -35 dB,
 * so a host who talks softly or says nothing for a while looks exactly like a
 * dead mic to it. This reads the level of the audio we are actually sending,
 * from the sender's own WebRTC totals: a dead mic (muted in the OS, a broken
 * device, a stopped audio engine) sends digital zero, while a live one always
 * picks up some room noise. No Web Audio involved, so a browser whose audio
 * engine is the broken part still gets an honest answer.
 */

/** At or below this the track is sending silence. 16-bit digital zero sits at
 *  -91 dB or lower. Stricter than the -70 the recorder check uses
 *  (measureRecentRadio): that one judges the finished recording, this one must
 *  never fire on a quiet host. */
export const DEAD_MIC_DB = -80;

/** Cumulative totals for one audio source, as WebRTC reports them. */
export type AudioSourceTotals = { id: string; energy: number; seconds: number };

export function audioSourceTotals(
  report: Iterable<[string, Record<string, unknown>]>,
): AudioSourceTotals | null {
  for (const [, s] of report) {
    if (
      s.type === "media-source" &&
      s.kind === "audio" &&
      typeof s.totalAudioEnergy === "number" &&
      typeof s.totalSamplesDuration === "number"
    ) {
      return { id: String(s.id), energy: s.totalAudioEnergy, seconds: s.totalSamplesDuration };
    }
  }
  return null;
}

/**
 * Do two readings a few seconds apart prove the mic is picking something up?
 * null = no verdict: the browser does not report totals, this is the first
 * reading, or the track was replaced in between (its totals start again).
 */
export function micIsAlive(
  prev: AudioSourceTotals | null,
  next: AudioSourceTotals | null,
): boolean | null {
  if (!prev || !next || prev.id !== next.id || next.seconds < prev.seconds) return null;
  const seconds = next.seconds - prev.seconds;
  if (seconds === 0) return false; // the audio engine delivered nothing at all
  return 10 * Math.log10((next.energy - prev.energy) / seconds) > DEAD_MIC_DB;
}
