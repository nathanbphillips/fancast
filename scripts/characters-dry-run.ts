/**
 * Dry run of one room-character tick (FR-27.10) for one room. Reads Bluesky
 * and calls the model, then prints what the characters would post. Writes
 * nothing and posts nothing.
 *
 *   npm run characters:dry-run -- <roomId> [roomState]
 *
 * roomState (optional) pretends the room is at that stage, e.g. second_half.
 */
import { createClient } from "@supabase/supabase-js";
import { loadCharacterRoomFacts } from "@/lib/characters";
import { runCharacterTick } from "@/lib/characterTick";
import type { RoomState } from "@/lib/db/types";

async function main() {
  const [roomId, state] = process.argv.slice(2);
  if (!roomId) throw new Error("usage: npm run characters:dry-run -- <roomId> [roomState]");
  const service = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
  const facts = await loadCharacterRoomFacts(service, roomId);
  if (!facts) throw new Error("room not found");
  const [report] = await runCharacterTick(
    service,
    [{ ...facts, state: (state as RoomState | undefined) ?? facts.state }],
    { dryRun: true },
  );
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
