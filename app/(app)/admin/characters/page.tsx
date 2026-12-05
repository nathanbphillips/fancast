import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createServiceClient, getCurrentUserAndProfile } from "@/lib/db/server";
import { isAdmin } from "@/lib/roles";
import { brand } from "@/lib/brand";
import { Avatar } from "@/components/Avatar";
import { CharacterSwitch } from "@/components/admin/CharacterSwitch";

export const metadata: Metadata = { title: "Room characters" };
export const dynamic = "force-dynamic";

type Row = {
  user_id: string;
  active: boolean;
  sort_order: number;
  last_posted_at: string | null;
  profile: { username: string; avatar_url: string | null } | null;
};

/**
 * The room characters cast (FR-27.12): every character with an on/off switch.
 * An off character never posts. There are no personas (founder 2026-12-05):
 * every character writes from one shared directive. The cast is seeded by
 * `npm run seed:characters`; there is no editor here by design (non-goal).
 */
export default async function AdminCharactersPage() {
  const { user, profile } = await getCurrentUserAndProfile();
  if (!isAdmin(user?.id, profile)) redirect("/");

  const service = createServiceClient();
  const { data } = await service
    .from("characters")
    .select(
      "user_id, active, sort_order, last_posted_at, profile:profiles!characters_user_id_fkey(username, avatar_url)",
    )
    .order("sort_order", { ascending: true });
  const cast = (data ?? []) as unknown as Row[];
  const onCount = cast.filter((c) => c.active).length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/admin" className="text-sm text-secondary transition-colors hover:text-primary">
        ← Admin
      </Link>
      <h1 className="t-h2 mt-2">Room characters</h1>
      <p className="mt-1.5 text-[15px] text-secondary">
        <span className="tabular-nums">{onCount}</span> of{" "}
        <span className="tabular-nums">{cast.length}</span> switched on. They
        post only in {brand.name} match rooms, and never count toward any number.
      </p>

      {cast.length === 0 && (
        <p className="mt-8 border border-line bg-surface p-6 text-center text-sm text-secondary">
          No characters yet. Run the seed script.
        </p>
      )}

      <ul className="mt-7 divide-y divide-line border-y border-line">
        {cast.map((c) => {
          const username = c.profile?.username ?? "unknown";
          return (
            <li key={c.user_id} className="flex items-center gap-3 py-3">
              <Avatar src={c.profile?.avatar_url ?? null} name={username} size={36} />
              <div className="min-w-0 flex-1">
                <Link href={`/${username}`} className="text-sm font-bold hover:text-red">
                  {username}
                </Link>
                <p className="mt-0.5 font-mono text-[11px] text-secondary tabular-nums">
                  {c.last_posted_at
                    ? `Last posted ${new Date(c.last_posted_at).toLocaleString("en-GB", {
                        timeZone: "Europe/London",
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`
                    : "Not posted yet"}
                </p>
              </div>
              <CharacterSwitch
                userId={c.user_id}
                username={username}
                initialActive={c.active}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
