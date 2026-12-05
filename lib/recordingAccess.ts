import "server-only";
import { brand } from "@/lib/brand";
import type { createServiceClient } from "@/lib/db/server";
import { isRoomHost } from "@/lib/roomHosts";

/**
 * Who may touch a room's recording, and what its files are called. Shared by
 * /api/recordings (status + panel), /api/recordings/download (the short-lived
 * redirect every download link goes through) and /api/recordings/recorder-check.
 */

type Service = ReturnType<typeof createServiceClient>;

export type RecordingRoom = {
  id: string;
  commentator_id: string;
  /** discussion rooms carry a free-text title and NO fixture */
  title: string | null;
  fixture: {
    home_score: number | null;
    away_score: number | null;
    home_team: string;
    away_team: string;
    kickoff_utc: string;
  } | null;
};

/** A recording and its files belong to the room's hosts (+admin). */
export async function authorizeRecordingRoom(
  service: Service,
  roomId: string,
  userId: string,
  admin: boolean,
): Promise<
  | { error: "not_found"; room: null }
  | { error: "forbidden"; room: null }
  | { error: null; room: RecordingRoom }
> {
  const { data: room } = await service
    .from("rooms")
    .select(
      "id, commentator_id, title, fixture:fixtures(home_team, away_team, kickoff_utc, home_score, away_score)",
    )
    .eq("id", roomId)
    .maybeSingle<RecordingRoom>();
  if (!room) return { error: "not_found", room: null };
  // FR-25.7: both accepted hosts get full recording access
  if (!(await isRoomHost(service, userId, room.id)) && !admin) {
    return { error: "forbidden", room: null };
  }
  return { error: null, room };
}

/** Normalised fixture (PostgREST may type the embed as an array) plus the
 *  labels every filename is built from. */
export function recordingLabels(room: RecordingRoom) {
  const fxRaw = room.fixture as unknown;
  const fx = (Array.isArray(fxRaw) ? fxRaw[0] : fxRaw) as RecordingRoom["fixture"] | undefined;
  const fixtureLabel = fx
    ? `${fx.home_team} vs ${fx.away_team}`
    : (room.title ?? `${brand.name} show`);
  const dateLabel = (fx?.kickoff_utc ?? new Date().toISOString()).slice(0, 10);
  return { fx: fx ?? null, fixtureLabel, dateLabel };
}

/** Which file of a recording: the full MP3, the zip, or one cut by its idx. */
export type RecordingFileKey = "full" | "zip" | `${number}`;

/** The link pages hand out. It never expires: the redirect signs a fresh
 *  5-minute storage URL at click time, so a page left open for hours still
 *  downloads (signed-at-page-load links died after 1h with InvalidJWT). */
export function recordingDownloadHref(roomId: string, file: RecordingFileKey): string {
  return `/api/recordings/download?room=${encodeURIComponent(roomId)}&file=${encodeURIComponent(file)}`;
}
