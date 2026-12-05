/**
 * Seed the room characters cast (FR-27.1).
 * Usage: npm run seed:characters
 *
 * Every profile needs an auth user (profiles.user_id references auth.users),
 * so each character gets one that can never sign in: an undeliverable,
 * unconfirmed `.invalid` address, no password we set (Supabase stores a random
 * one nobody knows), and a ~100-year ban. The profile is then
 * flagged is_character with the service role (no client route can set it).
 *
 * No personas (founder 2026-12-05): a character is just a username; all of
 * them write from the shared characterDirective. New characters start
 * switched on.
 *
 * Safe to re-run. Existing characters are reused and their on/off switch is
 * NEVER touched (the admin page owns it). A cast username already held by a
 * real person stops the script instead of taking the name over.
 */
import { createClient } from "@supabase/supabase-js";
import { CHARACTER_CAST } from "../lib/characterCast";

const BAN_FOREVER = "876000h"; // ~100 years

async function main() {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );

  // refuse up front if any cast name belongs to a real person
  const { data: holders, error: holdersErr } = await supabase
    .from("profiles")
    .select("username, is_character")
    .in("username", [...CHARACTER_CAST]);
  if (holdersErr) throw new Error(holdersErr.message);
  const taken = (holders ?? []).filter((h) => !h.is_character);
  if (taken.length > 0) {
    console.error(
      `stopped: these cast usernames belong to real accounts: ${taken.map((t) => t.username).join(", ")}`,
    );
    process.exit(1);
  }

  for (const [i, username] of CHARACTER_CAST.entries()) {
    const { data: existing } = await supabase
      .from("profiles")
      .select("user_id")
      .eq("username", username)
      .maybeSingle<{ user_id: string }>();

    let userId = existing?.user_id;
    if (!userId) {
      const { data: created, error } = await supabase.auth.admin.createUser({
        email: `${username.toLowerCase()}@characters.invalid`,
        email_confirm: false,
        ban_duration: BAN_FOREVER,
        user_metadata: { room_character: true },
      });
      if (error || !created.user) {
        throw new Error(`${username}: auth user failed: ${error?.message}`);
      }
      userId = created.user.id;

      const { error: profErr } = await supabase.from("profiles").insert({
        user_id: userId,
        username,
        role: "listener",
        is_character: true,
      });
      if (profErr) {
        // don't leave an orphan auth user behind
        await supabase.auth.admin.deleteUser(userId);
        throw new Error(`${username}: profile failed: ${profErr.message}`);
      }
    } else {
      const { error } = await supabase
        .from("profiles")
        .update({ is_character: true })
        .eq("user_id", userId);
      if (error) throw new Error(`${username}: profile update failed: ${error.message}`);
    }

    const { data: castRow } = await supabase
      .from("characters")
      .select("active")
      .eq("user_id", userId)
      .maybeSingle<{ active: boolean }>();
    if (castRow) {
      const { error } = await supabase
        .from("characters")
        .update({ sort_order: i + 1 })
        .eq("user_id", userId);
      if (error) throw new Error(`${username}: cast update failed: ${error.message}`);
      console.log(`kept     ${username} (${castRow.active ? "on" : "off"})`);
    } else {
      const { error } = await supabase.from("characters").insert({
        user_id: userId,
        active: true,
        sort_order: i + 1,
      });
      if (error) throw new Error(`${username}: cast insert failed: ${error.message}`);
      console.log(`seeded   ${username} (on)`);
    }
  }

  const { count } = await supabase
    .from("characters")
    .select("*", { count: "exact", head: true })
    .eq("active", true);
  console.log(`done: ${CHARACTER_CAST.length} characters, ${count ?? 0} switched on`);
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
