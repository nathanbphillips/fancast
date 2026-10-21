import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";
import { OG, ogFontOptions, ogFonts } from "@/lib/og/fonts";
import { fixtureLayout } from "@/lib/og/fixture-layout";

/**
 * The per-room share card itself (1200x630), separate from the route that
 * looks the room up, so scripts/og-card-test.ts can render it with sample
 * fixtures and no database. See app/(app)/room/[id]/opengraph-image.tsx.
 */
export const roomCardSize = { width: 1200, height: 630 };

export async function renderRoomCard({
  home,
  away,
  host,
}: {
  home: string;
  away: string;
  host: string | null;
}) {
  const size = roomCardSize;
  // measured against the same Anton bytes the renderer draws with
  const layout = fixtureLayout((await ogFonts()).anton, home, away);
  const vSize = layout.vSize;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: OG.paper,
          color: OG.ink,
          fontFamily: "Newsreader",
          padding: "0 72px 52px",
        }}
      >
        {/* masthead: 6px ink rule, wordmark strip, 2px rule */}
        <div style={{ display: "flex", height: "10px", background: OG.ink, width: "100%", marginTop: "44px" }} />
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 4px",
          }}
        >
          <div
            style={{
              display: "flex",
              fontFamily: "Anton",
              fontSize: "44px",
              letterSpacing: "0.01em",
            }}
          >
            <span style={{ color: OG.red }}>{brand.logoParts.accent}</span>
            <span style={{ color: OG.ink }}>{brand.logoParts.base}</span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              fontSize: "24px",
              letterSpacing: "0.14em",
              color: OG.red,
            }}
          >
            <div
              style={{
                display: "flex",
                width: "14px",
                height: "14px",
                borderRadius: "9999px",
                background: OG.red,
              }}
            />
            MATCHDAY ROOM
          </div>
        </div>
        <div style={{ display: "flex", height: "2px", background: OG.ink, width: "100%" }} />

        {/* fixture */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
          }}
        >
          {/* one line when it fits; otherwise home on the first line and the
              red "v" starting the second (lib/og/fixture-layout.ts) */}
          <div
            style={{
              display: "flex",
              flexDirection: layout.lines === 2 ? "column" : "row",
              alignItems: layout.lines === 2 ? "flex-start" : "baseline",
              fontFamily: "Anton",
              fontSize: `${layout.fontSize}px`,
              lineHeight: 1.02,
              letterSpacing: "0.01em",
              maxWidth: "1040px",
              textTransform: "uppercase",
            }}
          >
            {!away ? (
              <span>{home}</span>
            ) : layout.lines === 1 ? (
              <>
                <span>{home}</span>
                <span style={{ color: OG.red, fontSize: `${vSize}px`, padding: "0 26px" }}>v</span>
                <span>{away}</span>
              </>
            ) : (
              /* its own column block, not a fragment: the card renderer laid
                 a fragment's children out in a row whatever the parent said */
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex" }}>{home}</div>
                <div style={{ display: "flex", alignItems: "baseline" }}>
                  <span style={{ color: OG.red, fontSize: `${vSize}px`, paddingRight: "26px" }}>v</span>
                  <span>{away}</span>
                </div>
              </div>
            )}
          </div>
          <div
            style={{
              display: "flex",
              marginTop: "26px",
              fontStyle: "italic",
              fontSize: "32px",
              opacity: 0.8,
            }}
          >
            {host ? `Hosted by @${host} · ` : ""}Listen alongside on your own stream
          </div>
        </div>

        {/* footer rule + compliance line */}
        <div style={{ display: "flex", height: "2px", background: OG.ink, width: "100%" }} />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "14px",
            paddingTop: "20px",
            fontSize: "24px",
            letterSpacing: "0.14em",
          }}
        >
          FREE TO LISTEN · AUDIO ONLY, ALWAYS
        </div>
      </div>
    ),
    { ...size, fonts: await ogFontOptions() },
  );
}
