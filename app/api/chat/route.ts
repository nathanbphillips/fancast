import { NextResponse, type NextRequest } from "next/server";
import { after } from "next/server";
import { z } from "zod";
import { requireParticipant } from "@/lib/api";
import { createServiceClient } from "@/lib/db/server";
import { recomputeUser } from "@/lib/fanScore";
import { isRoomHost } from "@/lib/roomHosts";
import {
  CHAT_BODY_MAX,
  NO_LINK,
  insertAndPublishChatMessage,
  type LinkPreview,
} from "@/lib/roomWrites";
import { isFetchableUrl, unfurl } from "@/lib/unfurl";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Links live in chat now: unfurl the first URL in a message body into a preview
 *  card. Returns the preview fields, or a blocklist error to reject the message
 *  (same no-piracy/no-unsafe rule the old Links feed enforced). */
async function previewForBody(
  service: SupabaseClient,
  body: string,
): Promise<{ ok: true; fields: LinkPreview } | { ok: false; error: string }> {
  const match = body.match(/https?:\/\/[^\s]+/i);
  if (!match) return { ok: true, fields: NO_LINK };
  let url: URL;
  try {
    url = new URL(match[0].replace(/[.,)\]]+$/, "")); // trim trailing punctuation
  } catch {
    return { ok: true, fields: NO_LINK };
  }
  if (!isFetchableUrl(url)) return { ok: true, fields: NO_LINK };

  const domain = url.hostname.toLowerCase().replace(/^www\./, "");
  const candidates = domain
    .split(".")
    .map((_, i, parts) => parts.slice(i).join("."))
    .filter((d) => d.includes("."));
  const { data: blocked } = await service
    .from("blocklist_domains")
    .select("domain")
    .in("domain", candidates)
    .limit(1);
  if (blocked && blocked.length > 0) {
    return {
      ok: false,
      error:
        "Links to that site aren't allowed here - see the community guidelines (no piracy, no unsafe downloads).",
    };
  }

  const og = await unfurl(url);
  return {
    ok: true,
    fields: {
      link_url: url.toString(),
      link_title: og.title,
      link_description: og.description,
      link_image: og.image,
      link_domain: domain,
    },
  };
}

const bodySchema = z.object({
  roomId: z.uuid(),
  body: z.string().trim().min(1).max(CHAT_BODY_MAX),
  // Phase 11: a threaded reply targets a parent message in the same room
  parentId: z.uuid().optional(),
});

/** Send a chat message. Rate limit (FR-8.5): burst 5 in any rolling 6s window
 *  (loosened from 3 after the first live test so excited fans aren't paced down
 *  at goals — live-test review 2026-08-05). */
export async function POST(request: NextRequest) {
  const caller = await requireParticipant();
  if (caller.error) return caller.error;

  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid message." }, { status: 400 });
  }
  const { roomId, body, parentId } = parsed.data;

  const service = createServiceClient();

  const { data: room } = await service
    .from("rooms")
    .select("id, state, commentator_id, chat_open")
    .eq("id", roomId)
    .maybeSingle();
  if (!room) {
    return NextResponse.json({ error: "Room not found." }, { status: 404 });
  }
  if (room.state === "wrapped") {
    return NextResponse.json(
      { error: "This room has ended." },
      { status: 403 },
    );
  }
  if (room.state === "scheduled") {
    return NextResponse.json(
      { error: "This room hasn't opened yet." },
      { status: 403 },
    );
  }
  // waiting room: commentator-only chat (FR-3.2) unless the commentator
  // opened chat early (founder decision 2026-06-11)
  if (
    room.state === "waiting" &&
    !room.chat_open &&
    !(await isRoomHost(service, caller.userId, room.id))
  ) {
    return NextResponse.json(
      { error: "Chat opens when the broadcast starts." },
      { status: 403 },
    );
  }

  // a reply must point at a message in this room; the DB trigger fills
  // root_id/depth, and a depth ceiling stops pathological self-reply chains
  if (parentId) {
    const { data: parent } = await service
      .from("chat_messages")
      .select("room_id, depth, hidden_by")
      .eq("id", parentId)
      .maybeSingle<{ room_id: string; depth: number; hidden_by: string | null }>();
    if (!parent || parent.room_id !== roomId) {
      return NextResponse.json({ error: "Reply target not found." }, { status: 404 });
    }
    if (parent.hidden_by !== null) {
      return NextResponse.json(
        { error: "You can't reply to a hidden message." },
        { status: 409 },
      );
    }
    if (parent.depth >= 40) {
      return NextResponse.json(
        { error: "This thread is too deep to reply to." },
        { status: 422 },
      );
    }
  }

  const windowStart = new Date(Date.now() - 6000).toISOString();
  const { count: recent } = await service
    .from("chat_messages")
    .select("*", { count: "exact", head: true })
    .eq("room_id", roomId)
    .eq("user_id", caller.userId)
    .gte("created_at", windowStart);
  if ((recent ?? 0) >= 5) {
    return NextResponse.json(
      { error: "Easy - you're sending too fast." },
      { status: 429 },
    );
  }

  // unfurl any link in the message into an inline preview (links live in chat now)
  const preview = await previewForBody(service, body);
  if (!preview.ok) {
    return NextResponse.json({ error: preview.error }, { status: 422 });
  }

  // shared persist-then-publish (also used by the room characters, FR-27.11)
  const sent = await insertAndPublishChatMessage(service, {
    roomId,
    userId: caller.userId,
    body,
    parentId: parentId ?? null,
    isWaitingRoom: room.state === "waiting",
    link: preview.fields,
  });
  if (!sent.ok) {
    return NextResponse.json({ error: sent.error }, { status: 500 });
  }
  const message = sent.row;

  // FR-24.5: a new comment bumps the author's fan score (nightly cron heals)
  after(() => recomputeUser(createServiceClient(), caller.userId));

  return NextResponse.json({ message }, { status: 201 });
}
