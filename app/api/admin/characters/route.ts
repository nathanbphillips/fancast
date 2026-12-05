import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireParticipant } from "@/lib/api";
import { createServiceClient } from "@/lib/db/server";
import { isAdmin } from "@/lib/roles";

const schema = z.object({ userId: z.uuid(), active: z.boolean() });

/**
 * Admin: switch one room character on or off (FR-27.12). An off character
 * never posts; the cast row and profile stay.
 */
export async function POST(request: NextRequest) {
  const caller = await requireParticipant();
  if (caller.error) return caller.error;
  if (!isAdmin(caller.userId, caller.profile)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const service = createServiceClient();
  const { data, error } = await service
    .from("characters")
    .update({ active: parsed.data.active })
    .eq("user_id", parsed.data.userId)
    .select("user_id, active")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Character not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, active: data.active });
}
