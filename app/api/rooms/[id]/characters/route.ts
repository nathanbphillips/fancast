import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { channels, publish } from "@/lib/ably";
import { requireParticipant } from "@/lib/api";
import { isCharacterRoomType } from "@/lib/characterEligibility";
import { loadCharacterRoomFacts } from "@/lib/characters";
import { createServiceClient } from "@/lib/db/server";
import { isAdmin } from "@/lib/roles";
import { isRoomHost } from "@/lib/roomHosts";

const bodySchema = z.object({ on: z.boolean() });

/**
 * Host switch for room characters (FR-27.4, "Characters: on/off" on the
 * production desk). Host or admin. Persisted on rooms.characters_on (DB is
 * truth; the tick re-reads it every 30s, so "off" stops new character
 * messages within one tick), then published on the control channel with a
 * timestamp so a rewind replay can never flip it back.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const caller = await requireParticipant();
  if (caller.error) return caller.error;

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const service = createServiceClient();
  const room = await loadCharacterRoomFacts(service, id);
  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (
    !(await isRoomHost(service, caller.userId, room.id)) &&
    !isAdmin(caller.userId, caller.profile)
  ) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  if (!isCharacterRoomType(room)) {
    return NextResponse.json(
      { error: "Characters only run in eligible match rooms." },
      { status: 409 },
    );
  }

  const { error } = await service
    .from("rooms")
    .update({ characters_on: parsed.data.on })
    .eq("id", room.id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await publish(channels.control(room.id), "characters", {
    on: parsed.data.on,
    ts: new Date().toISOString(),
  });
  return NextResponse.json({ on: parsed.data.on });
}
