// Renders the room share card for sample fixtures and checks the layout rule
// (lib/og/fixture-layout.ts): one line when it fits, otherwise two with the
// red "v" starting the second. Writes PNGs to OG_OUT (default ./og-test-out)
// so they can be looked at.  npm run test:og
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fixtureLayout } from "../lib/og/fixture-layout";
import { ogFonts } from "../lib/og/fonts";
import React from "react";

const out = process.env.OG_OUT ?? path.join(process.cwd(), "og-test-out");
mkdirSync(out, { recursive: true });

const cases: [string, string, 1 | 2][] = [
  ["Arsenal", "Chelsea", 1],
  ["Arsenal", "Leeds United", 1],
  ["FC Bayern München", "Arsenal", 2],
  ["Nottingham Forest", "Arsenal", 2],
  ["Arsenal", "Wolverhampton Wanderers", 2],
  ["Brighton & Hove Albion", "Arsenal", 2],
];

async function main() {
  // tsx compiles the card markup to React.createElement; Next does not need this
  (globalThis as { React?: typeof React }).React = React;
  const { renderRoomCard } = await import("../lib/og/room-card");
let failed = 0;
for (const [home, away, want] of cases) {
  const got = fixtureLayout((await ogFonts()).anton, home, away);
  const ok = got.lines === want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${home} v ${away}: ${got.lines} line(s) at ${got.fontSize}px`);
  const res = await renderRoomCard({ home, away, host: "nathan" });
  const file = path.join(out, `${home} v ${away}.png`.replace(/[^a-z0-9 .v-]/gi, "_"));
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}
console.log(failed ? `\n${failed} FAILED` : "\nALL OG CARD TESTS PASSED");
process.exit(failed ? 1 : 0);
}
main();
