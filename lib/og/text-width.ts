/**
 * Exact text widths for the share cards, read from the font file itself (the
 * same TTF bytes the card renderer uses, lib/og/fonts.ts). Anton's letters vary
 * too much (W and M against I) for a per-character estimate: one undershot
 * "Wolverhampton Wanderers" into three lines and overshot "Leeds United" into
 * two. Reads only what width needs: the character map (cmap format 4, which
 * covers every Basic Multilingual Plane letter, so Ü and é too), the advance
 * widths (hmtx) and the units per em (head).
 */

type Metrics = { unitsPerEm: number; advanceOf: (codePoint: number) => number };

const cache = new WeakMap<Buffer, Metrics>();

function parse(font: Buffer): Metrics {
  const tables = new Map<string, number>();
  const numTables = font.readUInt16BE(4);
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    tables.set(font.toString("latin1", rec, rec + 4), font.readUInt32BE(rec + 8));
  }
  const at = (tag: string) => {
    const off = tables.get(tag);
    if (off === undefined) throw new Error(`font has no ${tag} table`);
    return off;
  };

  const unitsPerEm = font.readUInt16BE(at("head") + 18);
  const numberOfHMetrics = font.readUInt16BE(at("hhea") + 34);
  const hmtx = at("hmtx");
  const advanceOfGlyph = (glyph: number) =>
    font.readUInt16BE(hmtx + 4 * Math.min(glyph, numberOfHMetrics - 1));

  // cmap: the Windows Unicode BMP subtable (platform 3, encoding 1), format 4
  const cmap = at("cmap");
  let sub = -1;
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const rec = cmap + 4 + i * 8;
    if (font.readUInt16BE(rec) === 3 && font.readUInt16BE(rec + 2) === 1) {
      sub = cmap + font.readUInt32BE(rec + 4);
    }
  }
  if (sub < 0 || font.readUInt16BE(sub) !== 4) throw new Error("font has no format 4 cmap");
  const segX2 = font.readUInt16BE(sub + 6);
  const ends = sub + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const rangeOffsets = deltas + segX2;

  const glyphOf = (cp: number) => {
    for (let i = 0; i < segX2; i += 2) {
      if (cp > font.readUInt16BE(ends + i)) continue;
      const start = font.readUInt16BE(starts + i);
      if (cp < start) return 0;
      const delta = font.readInt16BE(deltas + i);
      const ro = font.readUInt16BE(rangeOffsets + i);
      if (ro === 0) return (cp + delta) & 0xffff;
      const g = font.readUInt16BE(rangeOffsets + i + ro + 2 * (cp - start));
      return g === 0 ? 0 : (g + delta) & 0xffff;
    }
    return 0;
  };

  return { unitsPerEm, advanceOf: cp => advanceOfGlyph(glyphOf(cp)) };
}

/** Width in px of `text` set in `font` at `fontSize`, with letterSpacing in em. */
export function textWidth(font: Buffer, text: string, fontSize: number, letterSpacingEm = 0) {
  let m = cache.get(font);
  if (!m) { m = parse(font); cache.set(font, m); }
  let units = 0;
  let chars = 0;
  for (const ch of text) { units += m.advanceOf(ch.codePointAt(0) ?? 0); chars++; }
  return (units / m.unitsPerEm) * fontSize + chars * letterSpacingEm * fontSize;
}
