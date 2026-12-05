import { NextResponse, after, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createServiceClient } from "@/lib/db/server";
import { loadCharacterRoomFacts, loadEligibleCharacterRooms } from "@/lib/characters";
import { runCharacterTick } from "@/lib/characterTick";

/**
 * POST /api/characters/tick (FR-27.10). Called every 30s by Supabase Cron
 * with `Authorization: Bearer ${CHARACTERS_TICK_SECRET}`. Returns at once
 * when no eligible room is live; otherwise answers 202 and runs the rooms
 * after the response, so the cron call never waits on the model or the
 * spaced sends.
 *
 * Dry run: `{ "dryRun": true }` runs synchronously and returns what each room
 * would post, writing nothing. `roomId` (dry run only) previews one room even
 * when it is not live or the global switch is off, for testing.
 */

export const maxDuration = 60;

const schema = z.object({
  dryRun: z.boolean().optional(),
  roomId: z.string().uuid().optional(),
});

function authorized(req: NextRequest): boolean {
  const secret = process.env.CHARACTERS_TICK_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const { dryRun, roomId } = parsed.data;
  const service = createServiceClient();

  if (dryRun) {
    let rooms;
    if (roomId) {
      const facts = await loadCharacterRoomFacts(service, roomId);
      if (!facts || facts.kind !== "match") {
        return NextResponse.json({ error: "Not a match room" }, { status: 404 });
      }
      rooms = [facts];
    } else {
      rooms = await loadEligibleCharacterRooms(service);
    }
    const reports = await runCharacterTick(service, rooms, { dryRun: true });
    return NextResponse.json({ dryRun: true, rooms: reports });
  }

  const rooms = await loadEligibleCharacterRooms(service);
  if (rooms.length === 0) return NextResponse.json({ rooms: 0 });
  after(async () => {
    const reports = await runCharacterTick(service, rooms);
    // one line per room in the Vercel logs (no message text)
    for (const r of reports) {
      console.log(
        "character tick",
        JSON.stringify({
          room: r.roomId,
          skipped: r.skipped,
          tier: r.tier,
          due: r.due?.length,
          budget: r.budget,
          hold: r.holdOpen,
          posts: r.blueskyPosts,
          drafts: r.drafts?.length,
          rejected: r.rejected?.map((x) => x.reason),
          sent: r.sent,
          costUsd: r.usage?.costUsd,
          ms: r.ms,
        }),
      );
    }
  });
  return NextResponse.json({ rooms: rooms.length }, { status: 202 });
}
