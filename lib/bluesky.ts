import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Bluesky post search for the room characters (FR-27.5). One signed-in
 * session, reused: Bluesky allows only 10 sign-ins a day per account
 * (createSession ratelimit-policy 10;w=86400, measured 2026-12-05), so the
 * session lives in `character_bluesky_session` (migration 0058) and is
 * refreshed, never re-created on every tick. Search itself allows 3000 calls
 * per 5 minutes. Post text is returned to the caller for one tick only and
 * is never stored (27.5).
 */

const PDS = "https://bsky.social/xrpc";
const REFRESH_EARLY_MS = 5 * 60_000;

type Session = { did: string; accessJwt: string; refreshJwt: string };

/** exp claim of a JWT in epoch ms, or 0 if unreadable */
function jwtExpMs(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    return typeof payload.exp === "number" ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

async function xrpcPost(method: string, body: unknown, bearer?: string): Promise<Session> {
  const res = await fetch(`${PDS}/${method}`, {
    method: "POST",
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Bluesky ${method} responded ${res.status}`);
  const s = (await res.json()) as Session;
  return { did: s.did, accessJwt: s.accessJwt, refreshJwt: s.refreshJwt };
}

async function saveSession(service: SupabaseClient, s: Session): Promise<void> {
  await service.from("character_bluesky_session").upsert({
    id: 1,
    did: s.did,
    access_jwt: s.accessJwt,
    refresh_jwt: s.refreshJwt,
    updated_at: new Date().toISOString(),
  });
}

/** The stored session, refreshed when close to expiry; signs in only when
 *  there is no usable session at all. `force` refreshes regardless. */
async function getSession(service: SupabaseClient, force = false): Promise<Session> {
  const { data } = await service
    .from("character_bluesky_session")
    .select("did, access_jwt, refresh_jwt")
    .eq("id", 1)
    .maybeSingle<{ did: string; access_jwt: string; refresh_jwt: string }>();

  if (data) {
    const stored = { did: data.did, accessJwt: data.access_jwt, refreshJwt: data.refresh_jwt };
    if (!force && jwtExpMs(stored.accessJwt) - Date.now() > REFRESH_EARLY_MS) return stored;
    if (jwtExpMs(stored.refreshJwt) > Date.now()) {
      try {
        const fresh = await xrpcPost("com.atproto.server.refreshSession", null, stored.refreshJwt);
        await saveSession(service, fresh);
        return fresh;
      } catch {
        // fall through to a new sign-in
      }
    }
  }

  const identifier = process.env.BLUESKY_HANDLE;
  const password = process.env.BLUESKY_APP_PASSWORD;
  if (!identifier || !password) throw new Error("BLUESKY_HANDLE / BLUESKY_APP_PASSWORD not set");
  const created = await xrpcPost("com.atproto.server.createSession", { identifier, password });
  await saveSession(service, created);
  return created;
}

type SearchResponse = {
  posts?: { indexedAt?: string; record?: { text?: string } }[];
};

/** Newest English posts matching `q` since `sinceIso`. Retries once with a
 *  refreshed session on a 401. */
export async function searchBluesky(
  service: SupabaseClient,
  q: string,
  sinceIso: string,
  limit = 50,
): Promise<{ text: string; indexedAt: string }[]> {
  const params = new URLSearchParams({
    q,
    sort: "latest",
    lang: "en",
    since: sinceIso,
    limit: String(limit),
  });
  const url = `${PDS}/app.bsky.feed.searchPosts?${params}`;
  let session = await getSession(service);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${session.accessJwt}` },
      cache: "no-store",
    });
    if (res.status === 401 && attempt === 0) {
      session = await getSession(service, true);
      continue;
    }
    if (!res.ok) throw new Error(`Bluesky search responded ${res.status}`);
    const body = (await res.json()) as SearchResponse;
    return (body.posts ?? [])
      .map((p) => ({ text: p.record?.text ?? "", indexedAt: p.indexedAt ?? "" }))
      .filter((p) => p.text.trim().length > 0);
  }
  return [];
}

/** Remove links and handles from a post before the model sees it (27.9: no
 *  handles, no links), and keep it short. */
export function cleanPostText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bwww\.\S+/gi, "")
    .replace(/(^|[^\w])@[\w.-]+/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}
