import { textWidth } from "./text-width";

/**
 * How the share card sets the fixture (founder 2026-10-21): one line when it
 * fits, otherwise two, the home side on the first and the red "v" starting
 * the second ("v Arsenal"). Long names ran off the card on one line because
 * the image renderer does not wrap a row of words (FC Bayern München,
 * Nottingham Forest). On two lines the size comes down only if a single line
 * is still too wide (Wolverhampton Wanderers).
 *
 * Widths are measured from the Anton font file (lib/og/text-width.ts), set
 * uppercase with the card's 0.01em letter spacing, so the choice matches what
 * is drawn.
 */
export const MAX_WIDTH = 1040; // the card's 1200px less its 72px side padding, rounded down
// room for the renderer's rounding: measured widths came within 3px of the
// drawn ones on 2026-10-21 (Arsenal 368 measured, 365 drawn)
const SAFETY = 0.99;
const FULL = 112; // the fixture's font size when it fits
const SOLO = 96; // home team alone (no fixture)
const SPACING = 0.01; // letterSpacing in em, as the card sets it
const V_RATIO = 64 / 112; // the red "v" against the names
const V_PAD = 26; // px of space either side of the "v"

export type FixtureLayout = { lines: 1 | 2; fontSize: number; vSize: number };

export function fixtureLayout(anton: Buffer, home: string, away: string): FixtureLayout {
  const room = MAX_WIDTH * SAFETY;
  const w = (s: string, size: number) => textWidth(anton, s.toUpperCase(), size, SPACING);
  const vAt = (size: number) => Math.round(size * V_RATIO);

  if (!away) return { lines: 1, fontSize: SOLO, vSize: vAt(SOLO) };

  const oneLine = w(home, FULL) + w(away, FULL) + w("V", vAt(FULL)) + 2 * V_PAD;
  if (oneLine <= room) return { lines: 1, fontSize: FULL, vSize: vAt(FULL) };

  // two lines: the size that fits the wider line, never above FULL. Width
  // scales with size (bar the fixed v padding), so solve from FULL.
  const line1 = w(home, FULL);
  const line2Text = w(away, FULL) + w("V", vAt(FULL));
  const fit = Math.min(room / line1, (room - V_PAD) / line2Text);
  const fontSize = Math.min(FULL, Math.floor(FULL * fit));
  return { lines: 2, fontSize, vSize: vAt(fontSize) };
}
