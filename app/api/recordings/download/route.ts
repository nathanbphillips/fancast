import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { brand, recordingFileName } from "@/lib/brand";
import { requireParticipant } from "@/lib/api";
import { createServiceClient } from "@/lib/db/server";
import { ensureRecordingsPrivate } from "@/lib/egress";
import { isAdmin } from "@/lib/roles";
import { authorizeRecordingRoom, recordingLabels } from "@/lib/recordingAccess";

const REC_BUCKET = "recordings";
// long enough to start a big download, short enough that a copied link dies fast
const SIGNED_TTL_SECONDS = 5 * 60;

const query = z.object({
  room: z.uuid(),
  file: z.union([z.enum(["full", "zip"]), z.string().regex(/^\d{1,3}$/)]),
});

/**
 * GET /api/recordings/download?room={id}&file=full|zip|{segment idx}
 *
 * Every recording download link points here (2026-12-05). The pages used to
 * sign storage URLs for 1 hour at page load, so a page left open longer served
 * dead links (InvalidJWT, "exp" claim). This authorizes exactly like the
 * recordings panel, signs a fresh 5-minute URL carrying the filename, and
 * redirects to it. The storage path always comes from the database, never from
 * the request.
 */
export async function GET(request: NextRequest) {
  const caller = await requireParticipant();
  if (caller.error) return caller.error;

  const parsed = query.safeParse({
    room: request.nextUrl.searchParams.get("room"),
    file: request.nextUrl.searchParams.get("file"),
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const { room: roomId, file } = parsed.data;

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
  const { fixtureLabel, dateLabel } = recordingLabels(auth.room);

  const { data: rec } = await service
    .from("recordings")
    .select("id, status, full_mp3_path, zip_path")
    .eq("room_id", roomId)
    .maybeSingle();
  if (!rec || (rec.status !== "ready" && rec.status !== "damaged")) {
    return NextResponse.json({ error: "This recording isn't ready." }, { status: 404 });
  }

  let path: string | null = null;
  let filename = "";
  if (file === "full") {
    path = rec.full_mp3_path;
    filename = recordingFileName(fixtureLabel, dateLabel);
  } else if (file === "zip") {
    path = rec.zip_path;
    filename = `${brand.name} - ${fixtureLabel} - ${dateLabel}.zip`;
  } else {
    const { data: seg } = await service
      .from("recording_segments")
      .select("idx, label, storage_path")
      .eq("recording_id", rec.id)
      .eq("idx", Number(file))
      .maybeSingle();
    if (seg) {
      path = seg.storage_path;
      filename = recordingFileName(fixtureLabel, dateLabel, seg.idx, seg.label);
    }
  }
  if (!path) {
    // retention purged it, or it never existed
    return NextResponse.json(
      { error: "That file is no longer available." },
      { status: 404 },
    );
  }

  // defense in depth (M-C): never hand out links while the bucket is public
  await ensureRecordingsPrivate(service);

  const { data, error } = await service.storage
    .from(REC_BUCKET)
    .createSignedUrl(path, SIGNED_TTL_SECONDS, { download: filename });
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Couldn't prepare the download." }, { status: 502 });
  }
  const res = NextResponse.redirect(data.signedUrl, 302);
  // the signed URL is per-click; never let a cache replay an expired one
  res.headers.set("Cache-Control", "no-store");
  return res;
}
