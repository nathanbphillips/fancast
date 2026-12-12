/** Unit tests for the dead-mic check behind the host silence alarm (A4).
 *  Run: npm run test:mic */
import assert from "node:assert/strict";
import { audioSourceTotals, micIsAlive, type AudioSourceTotals } from "@/lib/micLevel";

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL  ${name}: ${(e as Error).message}`);
  }
}

const start: AudioSourceTotals = { id: "a", energy: 5, seconds: 100 };
/** totals after 3 more seconds at a steady level */
const after = (db: number): AudioSourceTotals => ({
  id: "a",
  energy: start.energy + 3 * 10 ** (db / 10),
  seconds: 103,
});

test("talking, talking softly and a silent but live room are all alive", () => {
  for (const db of [-15, -35, -45, -60, -72]) assert.equal(micIsAlive(start, after(db)), true, `${db}`);
});
test("digital zero and near it are dead", () => {
  assert.equal(micIsAlive(start, { ...start, seconds: 103 }), false);
  assert.equal(micIsAlive(start, after(-91)), false);
  assert.equal(micIsAlive(start, after(-85)), false);
});
test("a stopped audio engine (no samples at all) is dead", () => {
  assert.equal(micIsAlive(start, { ...start }), false);
});
test("no verdict without two readings of the same track", () => {
  assert.equal(micIsAlive(null, after(-20)), null);
  assert.equal(micIsAlive(start, null), null);
  assert.equal(micIsAlive(start, { ...after(-20), id: "b" }), null);
  assert.equal(micIsAlive(start, { id: "a", energy: 0, seconds: 1 }), null);
});
test("reads the audio source out of a stats report, or says it cannot", () => {
  const src = { type: "media-source", kind: "audio", id: "s1", totalAudioEnergy: 2, totalSamplesDuration: 9 };
  const out = { type: "outbound-rtp", kind: "audio", id: "o1" };
  assert.deepEqual(audioSourceTotals(new Map<string, Record<string, unknown>>([["o1", out], ["s1", src]])), {
    id: "s1",
    energy: 2,
    seconds: 9,
  });
  const bare = { type: "media-source", kind: "audio", id: "s1" };
  assert.equal(audioSourceTotals(new Map<string, Record<string, unknown>>([["s1", bare]])), null);
});

console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
