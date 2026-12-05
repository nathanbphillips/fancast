import type { SupabaseClient } from "@supabase/supabase-js";
import { channels, publish } from "@/lib/ably";
import type { ChatMessage, Question } from "@/lib/db/types";

/**
 * The ONE persist-then-publish path for chat messages and Ask the host
 * questions (golden rule 5: DB is truth, Ably is transport). Shared by the
 * human routes (/api/chat, /api/questions) and the room characters
 * (FR-27.11), so both get the same body limits, the same threading fields
 * and the same realtime events. Callers do their own authorization, room
 * state checks and throttling first: humans keep the send throttle, room
 * characters use the FR-27.7 pacing instead.
 */

export const CHAT_BODY_MAX = 500;
export const QUESTION_BODY_MAX = 280;

export type LinkPreview = {
  link_url: string | null;
  link_title: string | null;
  link_description: string | null;
  link_image: string | null;
  link_domain: string | null;
};
export const NO_LINK: LinkPreview = {
  link_url: null,
  link_title: null,
  link_description: null,
  link_image: null,
  link_domain: null,
};

export type WriteResult<T> = { ok: true; row: T } | { ok: false; error: string };

export async function insertAndPublishChatMessage(
  service: SupabaseClient,
  input: {
    roomId: string;
    userId: string;
    body: string;
    parentId?: string | null;
    isWaitingRoom: boolean;
    link?: LinkPreview;
  },
): Promise<WriteResult<ChatMessage>> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > CHAT_BODY_MAX) {
    return { ok: false, error: "Invalid message." };
  }
  const { data: message, error } = await service
    .from("chat_messages")
    .insert({
      room_id: input.roomId,
      user_id: input.userId,
      body,
      is_waiting_room: input.isWaitingRoom,
      parent_id: input.parentId ?? null,
      ...(input.link ?? NO_LINK),
    })
    .select("*, author:profiles!chat_messages_user_id_fkey(username, role, avatar_url)")
    .single<ChatMessage>();
  if (error || !message) return { ok: false, error: error?.message ?? "Insert failed." };

  await publish(channels.chat(input.roomId), "message", message);
  return { ok: true, row: message };
}

export async function insertAndPublishQuestion(
  service: SupabaseClient,
  input: { roomId: string; userId: string; body: string },
): Promise<WriteResult<Question>> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > QUESTION_BODY_MAX) {
    return { ok: false, error: "Invalid question." };
  }
  const { data: question, error } = await service
    .from("questions")
    .insert({ room_id: input.roomId, user_id: input.userId, body })
    .select(
      "*, author:profiles!questions_user_id_fkey(username, role, avatar_url, is_character)",
    )
    .single<Question>();
  if (error || !question) return { ok: false, error: error?.message ?? "Insert failed." };

  await publish(channels.chat(input.roomId), "question", question);
  return { ok: true, row: question };
}
