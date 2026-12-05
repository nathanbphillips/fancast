import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireParticipant } from "@/lib/api";
import { createServiceClient } from "@/lib/db/server";
import { isAdmin } from "@/lib/roles";
import { authorizeRecordingRoom } from "@/lib/recordingAccess";
import { measureRecentRadio } from "@/lib/recording";

// ~30 small downloads + one short ffmpeg pass
export const maxDuration = 30;

/**
 * GET /api/recordings/recorder-check?room={id} (host/admin only)
 *
 * The backstop for a silent show (2026-12-05): measures the newest ~30 radio
 * segments the LiveKit recorder uploaded and reports { segments, silent, level,
 * audibleSeconds, newestAgeSeconds }. The host console polls it every 60s while
 * live. It catches the recorder failing even when the mic is fine, which no
 * client-side meter can see.
 *
 * It lives UNDER /api/recordings on purpose: outputFileTracingIncludes is
 * keyed per route by page-path substring, and "/api/recordings" already
 * force-includes the ffmpeg binary for every route beneath it
 * (next.config.ts). A route anywhere else would ship without ffmpeg on Vercel.
 */
export async function GET(request: NextRequest) {
  const caller = await requireParticipant();
  if (caller.error) return caller.error;

  const roomId = request.nextUrl.searchParams.get("room");
  if (!roomId || !z.uuid().safeParse(roomId).success) {
    return NextResponse.json({ error: "Invalid room." }, { status: 400 });
  }

  const service = createServiceClient();
  const auth = await authorizeRecordingRoom(
    service,
    roomId,
    caller.userId,
    isAdmin(caller.userId, caller.profile),
  );
  if (auth.error === "not_found") {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (auth.error === "forbidden") {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  try {
    const check = await measureRecentRadio(service, roomId);
    return NextResponse.json(check, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("recorder check failed:", e);
    return NextResponse.json({ error: "Check failed." }, { status: 502 });
  }
}
