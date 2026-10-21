import { brand } from "@/lib/brand";
import { createServiceClient } from "@/lib/db/server";
import { looksLikeUuid } from "@/lib/slug";
import { renderRoomCard } from "@/lib/og/room-card";

/**
 * Per-room social-share card (1200x630): a programme cover for THIS fixture.
 * Paper field, ink masthead, the fixture in Anton with the red "v", the host
 * line in Newsreader italic. Text + rules only (no crest/photo: golden rule +
 * affiliation safety). Compliance: it advertises the listening room, never a
 * broadcast of the match. Node runtime; real fonts via lib/og/fonts.
 */

export const alt = `A ${brand.name} matchday room`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type RoomOg = {
  blurb: string | null;
  fixture: { home_team: string; away_team: string } | null;
  commentator: { username: string } | null;
};

export default async function RoomOgImage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  let home = "Arsenal";
  let away = "";
  let host: string | null = null;

  try {
    const byId = looksLikeUuid(id);
    if (byId || /^[a-z0-9-]{1,120}$/.test(id)) {
      const service = createServiceClient();
      const { data } = await service
        .from("rooms")
        .select(
          "blurb, fixture:fixtures(home_team, away_team), commentator:profiles!rooms_commentator_id_fkey(username)",
        )
        .eq(byId ? "id" : "slug", id)
        .maybeSingle<RoomOg>();
      if (data?.fixture) {
        home = data.fixture.home_team;
        away = data.fixture.away_team;
      }
      host = data?.commentator?.username ?? null;
    }
  } catch {
    /* fall back to a generic-but-branded card */
  }

  return renderRoomCard({ home, away, host });
}
