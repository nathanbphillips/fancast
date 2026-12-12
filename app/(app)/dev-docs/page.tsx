import type { Metadata } from "next";
import type { ReactNode } from "react";
import { brand } from "@/lib/brand";

/**
 * Developer handoff overview at /dev-docs. A single, comprehensive, accurate
 * map of the build for an incoming developer (telemetry + features). Reflects
 * what is ACTUALLY built, not the aspirational spec in docs/ARCHITECTURE.md.
 * Last full refresh: 2026-07-06 (post Cloud Design overhaul, Commentator
 * Platform Epic PRDs 01-09, avatar uploads, front-end review pass). Telemetry +
 * admin + live-test hardening update: 2026-08-05.
 *
 * Visibility: noindex + HTTP Basic auth in middleware.ts (any username;
 * password = DEV_DOCS_PASSWORD env, with a built-in fallback).
 */
export const metadata: Metadata = {
  title: "Developer overview",
  robots: { index: false, follow: false },
};

// ---- small presentational helpers (server component, no client JS) ----

function C({ children }: { children: ReactNode }) {
  return (
    <code className="fv-normal bg-raised px-1 py-0.5 font-mono text-[0.85em] text-primary">{children}</code>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-line pt-8">
      <h2 className="text-xl font-bold tracking-tight text-primary">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-secondary">{children}</div>
    </section>
  );
}

function H3({ children }: { children: ReactNode }) {
  return <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-primary">{children}</h3>;
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr className="bg-surface">
            {head.map((h) => (
              <th key={h} className="border-b border-line px-3 py-2 font-semibold text-primary">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="align-top">
              {r.map((cell, j) => (
                <td key={j} className="border-b border-line px-3 py-2 text-secondary">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UL({ children }: { children: ReactNode }) {
  return <ul className="ml-5 list-disc space-y-1.5">{children}</ul>;
}

const TOC: { id: string; label: string }[] = [
  { id: "tldr", label: "TL;DR" },
  { id: "quickpass", label: "Quick pass guide" },
  { id: "golden", label: "Non-negotiables" },
  { id: "stack", label: "Stack" },
  { id: "model", label: "Architecture model" },
  { id: "repo", label: "Repo layout" },
  { id: "data", label: "Data model" },
  { id: "realtime", label: "Realtime channels" },
  { id: "api", label: "API routes" },
  { id: "audio", label: "Audio pipeline" },
  { id: "matchdata", label: "Match-data pipeline" },
  { id: "security", label: "Auth & security" },
  { id: "features", label: "Feature tour" },
  { id: "status", label: "Build status" },
  { id: "telemetry", label: "Telemetry (read this)" },
  { id: "env", label: "Env & deployment" },
  { id: "conventions", label: "Conventions & gotchas" },
  { id: "gaps", label: "Known gaps / TODO" },
  { id: "dig", label: "Where to dig in" },
];

export default function DevDocsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <header className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-red">Internal handoff doc</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight text-primary">
          {brand.name} - developer overview
        </h1>
        <p className="mt-2 max-w-3xl text-[15px] text-secondary">
          A live fan-commentary platform for football (working name; rename pending). Self-serve
          commentators (solo or with an equal co-host) broadcast live audio for a match; listeners
          watch their own stream and get a synced clock, live stats, a threaded chat/links stream,
          reactions, questions, call-ins, RSVPs, and recordings - plus profiles, friends, follows, and
          email/push notifications around it. This page is a self-contained map of how it&apos;s
          built - written for an incoming developer reviewing the codebase and adding telemetry +
          features. It reflects what is <em>actually built</em> (the spec in <C>docs/</C> drifts in
          places - gaps are called out).
        </p>
        <p className="mt-2 text-sm text-secondary">
          Production: <C>https://arseradio.com</C> · Repo: <C>nathanbphillips/fancast</C> ·
          Stack: Next.js 15 (App Router) + React 19 + TypeScript strict + Tailwind v4.
        </p>
      </header>

      <div className="lg:grid lg:grid-cols-[200px_1fr] lg:gap-10">
        {/* sticky table of contents */}
        <nav className="mb-8 lg:sticky lg:top-6 lg:mb-0 lg:self-start" aria-label="Contents">
          <p className="mb-2 text-xs font-bold uppercase tracking-wide text-secondary">On this page</p>
          <ul className="space-y-1.5 text-[13px]">
            {TOC.map((t) => (
              <li key={t.id}>
                <a className="text-secondary hover:text-primary hover:underline" href={`#${t.id}`}>
                  {t.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main className="min-w-0 space-y-8">
          <Section id="tldr" title="TL;DR">
            <UL>
              <li>
                <b className="text-primary">What it is:</b> a fan hosts a live audio show for a
                football match; listeners watch the match on their own TV or stream and listen to the
                fan commentary alongside it. The hard problem the product solves: every viewer&apos;s
                feed has a different delay, so each listener <em>syncs the audio to their own
                screen</em> (a Web Audio ring buffer with a tap-to-calibrate offset). Everything else -
                threaded chat, live stats, polls, call-ins, recordings - hangs off that live room. The
                platform never shows the match itself; that&apos;s the legal foundation.
              </li>
              <li>
                <b className="text-primary">How it&apos;s built, in one breath:</b> a single Next.js
                app on Vercel. Postgres (Supabase) is the source of truth; Ably fans realtime events
                out to clients; LiveKit carries the audio. Every write is an API route that validates
                (zod) → saves → broadcasts; clients can rebuild full room state from the DB after any
                disconnect. No servers to run, ~40 tables, one daily cron.
              </li>
              <li>
                <b className="text-primary">Where it stands:</b> feature-complete and deployed to
                production, but <em>pre-launch with zero real users</em>. Not built: payments (Stripe
                tipping). Built but switched off pending keys: email + push notifications. Pending:
                the iOS-Safari audio certification pass, final name + logo.
              </li>
              <li>
                <b className="text-primary">Telemetry is now light but real:</b> a product-event
                stream (<C>events</C> table + <C>lib/track.ts</C> + <C>/api/events</C>) feeds an{" "}
                <C>/admin/insights</C> dashboard (signup funnel, retention, per-room), an in-room bug
                reporter (<C>bug_reports</C>), and client-side error capture (uncaught errors +
                rejections → <C>/admin/diagnostics</C>), on top of{" "}
                <C>listener_segments</C> (audio sessions). Still missing: APM/traces, a hosted error
                service (Sentry), and web-vitals. See the{" "}
                <a className="text-red hover:underline" href="#telemetry">Telemetry section</a>.
              </li>
            </UL>
          </Section>

          <Section id="quickpass" title="Doing a quick pass? Start here">
            <p>
              This page is a full reference; you don&apos;t need all of it. Pick your depth:
            </p>
            <UL>
              <li>
                <b className="text-primary">15 minutes (what is this?):</b> the TL;DR above,{" "}
                <a className="text-red hover:underline" href="#golden">Non-negotiables</a>,{" "}
                <a className="text-red hover:underline" href="#model">Architecture model</a>, then
                skim the <a className="text-red hover:underline" href="#features">Feature tour</a>.
                You&apos;ll understand the product and how data flows.
              </li>
              <li>
                <b className="text-primary">45 minutes (could I review a PR?):</b> add the{" "}
                <a className="text-red hover:underline" href="#data">Data model</a>,{" "}
                <a className="text-red hover:underline" href="#realtime">Realtime channels</a>, and{" "}
                <a className="text-red hover:underline" href="#security">Auth &amp; security</a>.
              </li>
              <li>
                <b className="text-primary">Hands-on:</b> the quickstart in{" "}
                <a className="text-red hover:underline" href="#env">Env &amp; deployment</a>, then
                open <C>components/room/RealtimeRoom.tsx</C> (the room), <C>lib/clock.ts</C>, and{" "}
                <C>lib/stats.ts</C> - those three files are most of the product.
              </li>
            </UL>
            <H3>Where a second pair of eyes is most valuable</H3>
            <p>If you&apos;re here to sanity-check the build rather than join it, these are the honest risk concentrations:</p>
            <ol className="ml-5 list-decimal space-y-1.5">
              <li>
                <b className="text-primary">The audio sync path</b> (<C>components/room/audio/</C>):
                WebRTC → AudioWorklet ring buffer → offset playback, with iOS Safari as the target
                platform. The riskiest tech in the product and the least conventionally testable.
              </li>
              <li>
                <b className="text-primary"><C>RealtimeRoom.tsx</C></b>: one large client orchestrator
                owns every subscription and all room state. Deliberate, but worth an opinion on
                long-term maintainability.
              </li>
              <li>
                <b className="text-primary">The security model</b>: RLS on every table + service-role
                writes only inside API routes after explicit auth checks. If that pattern has a hole
                anywhere, it matters everywhere.
              </li>
              <li>
                <b className="text-primary">Serverless media processing</b>: ffmpeg (recording recut)
                and sharp (avatars) inside Vercel functions - duration/memory ceilings under real load.
              </li>
              <li>
                <b className="text-primary">Rate limiting is per-lambda</b>, not global (known
                limitation; Upstash/Redis is the upgrade path).
              </li>
              <li>
                <b className="text-primary">Vendor coupling</b>: Sportmonks quota (rate-limited plan),
                Ably + LiveKit costs at concurrency - nothing measured under load yet.
              </li>
            </ol>
          </Section>

          <Section id="golden" title="The non-negotiables (read before touching anything)">
            <p>
              These are invariants, not preferences. They live in <C>CLAUDE.md</C> and are enforced
              throughout the code.
            </p>
            <ol className="ml-5 list-decimal space-y-1.5">
              <li>
                <b className="text-primary">Audio only, never the broadcast.</b> The platform must never
                transmit, embed, proxy, or unfurl-into-playback match video or broadcast audio. This is
                the legal basis of the product. (It&apos;s why link unfurling is SSRF-hardened and why
                there&apos;s a domain blocklist.)
              </li>
              <li>
                <b className="text-primary">DB is the source of truth; Ably is transport.</b> No client
                ever publishes to the control channel. Writes go API → Supabase → Ably.
              </li>
              <li>
                <b className="text-primary">Never tick the clock over the wire.</b> Room clock/state is
                event-sourced in <C>clock_events</C>; clients derive the running clock locally (one
                message per transition, not per second). See <C>lib/clock.ts</C>.
              </li>
              <li>
                <b className="text-primary">iOS Safari is the certification gate</b> for every audio
                feature. A feature isn&apos;t &quot;done&quot; for audio until it works there.
              </li>
              <li>
                <b className="text-primary">Brand strings live in one config.</b> The product will be
                renamed - all user-facing brand strings come from <C>lib/brand.ts</C>. Never hardcode the
                name in a component.
              </li>
              <li>
                <b className="text-primary">RLS everywhere.</b> Every Supabase table has row-level
                security; the anon key can read only what&apos;s public. Service-role writes happen only
                server-side in API routes after an explicit auth check.
              </li>
              <li>
                <b className="text-primary">Copy compliance is load-bearing.</b> Never imply we
                stream/show the match or carry broadcast audio (&quot;watch&quot; only ever = the
                user&apos;s own stream; we &quot;listen alongside&quot;); never imply official
                club/league/broadcaster affiliation; no crests/kits/player/broadcast imagery
                (abstract SVG only); &quot;attend&quot; only ever attaches to the <em>room</em>, never
                the match (strings in <C>lib/strings/attendance.ts</C>).
              </li>
              <li>
                <b className="text-primary">Never use an em-dash</b> in any document or user-facing
                string (founder rule). Code comments are exempt.
              </li>
            </ol>
          </Section>

          <Section id="stack" title="Stack">
            <Table
              head={["Layer", "Choice", "Notes"]}
              rows={[
                ["Frontend / host", "Next.js 15 App Router, React 19, TS strict, Tailwind v4, Vercel", "Server components by default; client components only where interactivity demands. PWA-capable (manifest + service worker)."],
                ["DB / auth / storage", "Supabase (Postgres + Auth + Storage)", "RLS everywhere. Magic-link + OAuth. Recording storage is S3-compatible (for LiveKit egress)."],
                ["Realtime", "Ably", "Per-room channels, presence (watching count), capability tokens for the private commentator channel."],
                ["Audio", "LiveKit Cloud", "WebRTC broadcast, call-in permission elevation, room-composite recording, HLS egress. @livekit/rtc-node is used in test scripts only."],
                ["Match data", "Sportmonks v3 (football)", "Plan covers Premier League / FA Cup / Carabao Cup / 2. Bundesliga ONLY. Arsenal=team 19, EPL=league 8 (lib/config.ts)."],
                ["Player links", "Fotmob (unofficial suggest endpoint)", "Link-out only, never embedded. Resolved server-side + cached."],
                ["Media processing", "ffmpeg-static + sharp in Vercel functions", "ffmpeg: MP3 stream-copy segment cutting on a wrapped recording. sharp: avatar uploads re-encoded to a 256px WebP (metadata stripped)."],
                ["Validation", "zod v4", "Every API route validates input before touching the DB."],
                ["Notifications", "Resend (email) + web-push (PWA push)", "BUILT (PRD-04): outbox with dedupe, per-user prefs, signed one-click unsubscribe, service worker. lib/notify/email.ts no-ops (logs) until RESEND_API_KEY + EMAIL_FROM are set; push needs the VAPID keys."],
                ["Fonts", "Anton / Hanken Grotesk / Space Mono (next/font)", "Cloud Design type system: Anton display via the .display class (uppercase, NEVER on tabular-nums), Hanken body/UI, Space Mono labels/eyebrows."],
                ["Payments", "Stripe", "DEFERRED - not yet built (no Stripe dep, no /api/stripe). Tipping is the Phase 9 remainder; tip rows will carry recipient_user_id from day one (co-host ruling)."],
              ]}
            />
          </Section>

          <Section id="model" title="Architecture model">
            <p>
              The whole system is one idea applied consistently: <b className="text-primary">DB is
              truth, Ably is transport, the clock is derived.</b>
            </p>
            <H3>The write path (memorize this)</H3>
            <p>
              Client action → <C>POST /api/...</C> (zod-validate) → persist to Supabase (service role,
              after an auth check) → <C>publish()</C> to the relevant Ably channel. The client&apos;s own
              optimistic update is confirmed by the echoed Ably event. Listeners apply the event live.
            </p>
            <H3>Reconnect / recovery</H3>
            <p>
              Brief Ably blips are covered by channel rewind (history replay). Longer drops are covered by{" "}
              <C>GET /api/rooms/[id]/snapshot</C> - a read-only reconcilable snapshot that rebuilds room
              state from the DB (state, clock events, chat threads, links, widgets, and the commentator&apos;s
              stat overrides). This is golden rule #2 made concrete; any new realtime state must also be in
              the snapshot.
            </p>
            <H3>The clock</H3>
            <p>
              Never sent as a ticking value. <C>clock_events</C> stores{" "}
              <C>{"{ action, server_ts, offset_seconds }"}</C> (start1h / halftime / start2h / fulltime /
              start_et / end_et / ±1s adjust). The client derives the running clock from those events plus
              wall-clock (<C>lib/clock.ts</C>, unit-tested). Score tracks the live provider; the clock does
              not.
            </p>
          </Section>

          <Section id="repo" title="Repo layout">
            <Table
              head={["Path", "What's there"]}
              rows={[
                [<C key="a">app/(app)/</C>, "The product + marketing site. Marketing: / (hybrid landing), /matches (schedule + RSVP), /how-it-works (listeners), /host (role-aware: marketing pitch OR the commentator dashboard), /about (manifesto + founder + FAQ). Product: /room/[id] (canonical /room/{slug}; uuid 301s), /{username} (root profiles; /u/* 301s), /settings, /host/new (fixture picker), /admin, /signin, /welcome, legal pages, and this /dev-docs. Has the app layout (AppHeader with mobile hamburger nav, SiteFooter, ToastProvider)."],
                [<C key="b">app/api/</C>, "All server routes (zod-validated). Grouped below. Also app/robots.ts, app/sitemap.ts, app/opengraph-image.tsx (default OG card) + app/(app)/room/[id]/opengraph-image.tsx (per-room OG card)."],
                [<C key="c">lib/</C>, "Pure logic + integrations: clock, markers, stats (Sportmonks normalize), history, statsCache, statOverrides, fotmob, fixtures (league-wide sync), adminFixtures, ably, livekit, egress, recording, unfurl, redirect (safeNextPath), ratelimit, standing, predictions/polls/ratings, callers, roles, api (auth helpers), config, brand, theme, slug, roomHosts (isRoomHost), createRoom, fixtureSearch (custom-room suggest), seasonHosting, friends, fanScore, avatars, reserved-usernames, commentator-terms. lib/notify/ = the notification engine (types, outbox, producers, email, push, render, tokens, urls). lib/strings/attendance.ts = the load-bearing attendance copy. lib/db/ = Supabase client/server/types + threads/matches/fixtures loaders. lib/hooks/ = useFixtureStats, useMatchHistory, useFotmobLinks."],
                [<C key="d">components/</C>, "UI. components/room/ (RealtimeRoom orchestrator, CommentatorBar, ClockControls, ShareButton, audio/, widgets), components/stats/ (StatsPanel + bars/timeline/lineups/pitch/info/history/editor), components/marketing/ (OnAirCard, HostLanding, NotifyForm, Faq), components/matches/ (MatchesSchedule, RoomRow), components/host/ (dashboard, cohost invites, RoomCreatePicker), components/friends/, components/admin/, plus shared (AppHeader, MatchHeader, Avatar, ProfilePopover, ClockState, Toast, Legal, SiteFooter…)."],
                [<C key="e">db/migrations/</C>, "Forward-only SQL migrations 0001–0044 (npm run migrate; tracked in public.schema_migrations). DB is kept AHEAD of code (back-compatible)."],
                [<C key="f">scripts/</C>, "tsx scripts: preflight (the match-day checker), migrate, grant-role, metrics, and ~25 phase smoke / unit-ish tests (see package.json). No Jest/Vitest - tests are standalone tsx scripts."],
                [<C key="g">docs/</C>, "The spec: ARCHITECTURE, PRD, DESIGN, PHASES (living status), METRICS, RUNBOOK, LEGAL_PAGES, AUDIT*, and DECISIONS, the decision log (the most current record of founder rulings). CLAUDE.md (repo root) is the short agent/dev brief."],
              ]}
            />
          </Section>

          <Section id="data" title="Data model (Supabase, RLS everywhere)">
            <p>
              ~42 tables across migrations 0001–0044. The ones you&apos;ll touch most:
            </p>
            <Table
              head={["Table", "Purpose / key fields"]}
              rows={[
                ["profiles", "user_id, username, role (listener/commentator/admin), standing, theme_pref, avatar_url (upload-only; see Security), about + social_links (commentator sections, fixed platform set incl. Bluesky), commentator_terms_accepted_at/version (self-serve upgrade, migration 0026), fan-score columns (migration 0032: comments + net weighted votes, floored at 0; matches attended at 15+min). Usernames exclude the reserved-route list; profiles live at root /{username}."],
                ["follows", "follower_id → commentator_id."],
                ["room_hosts", "Equal co-hosts (migration 0027, cap 2 in v1, schema supports N): room_id, user_id, status (invited/accepted/declined/left), invited_by. Every host permission check goes through lib/roomHosts.ts isRoomHost()."],
                ["host_team_subscriptions", "Season hosting (migration 0028, FR-20): one click schedules a room for every fixture a team plays; the daily cron auto-creates rooms for newly-appearing fixtures."],
                ["fixtures", "Match cache. id (PK), sportmonks_fixture_id (real upstream id; null until matched), source ('sportmonks'|'admin'), home/away team + ids, kickoff_utc, competition. League-wide EPL sync (FR-19.5). Admin-created games use a synthetic epoch-ms PK."],
                ["rooms", "id, fixture_id, commentator_id (creator), state (scheduled/waiting/pregame/live/postgame/wrapped/canceled), slug (immutable {home}-vs-{away}-{dd-mmm-yyyy}-{host}, canonical URL), blurb (140ch), postponed, rsvp_count (denormalized), scheduled_kickoff, broadcast_start, chat_open, links_open, hls_url, livekit_room."],
                ["clock_events", "Event-sourced clock (action, server_ts, offset_seconds). Never a ticking value."],
                ["chat_messages", "Threaded: parent_id / root_id / depth (migration 0018, BEFORE-INSERT trigger). hidden_by, score (weighted), created_at, inline link-preview fields (migration 0024). Replies are just chat_messages rows on the same channel."],
                ["message_votes / message_flags", "Per-user votes (±1, weighted) + flags (weight, 10/match budget, ≥3.0 weighted hides)."],
                ["links / link_votes", "Submitted links (server-side OG unfurl), hidden flag (RLS-redacted like chat, migration 0017)."],
                ["questions / talk_requests / speaker_events", "Private commentator inbox + call-in lifecycle + on-air audit."],
                ["slider_votes / predictions / polls+poll_votes / player_ratings", "The in-stream widgets (migration 0015). Owner-only RLS; aggregates published on the control channel."],
                ["listener_segments", "Audio sessions: room_id, user_id (null=anon), mode (live/radio), started_at, last_seen_at, ended_at. The ONLY analytics today (migration 0016)."],
                ["recordings / recording_segments", "Egress MP3 + per-segment cuts. Commentator/admin-only; downloads via signed URLs."],
                ["player_fotmob", "Cache of Sportmonks player id → Fotmob profile URL (migration 0021)."],
                ["fixture_stats_cache", "Daily-warmed snapshot of a fixture's match data (migration 0022) - cold-start/outage fallback for the stats proxy."],
                ["room_stat_overrides", "Commentator corrections to the Info + Line-ups panels (migration 0023), merged onto Sportmonks data client-side."],
                ["notifications_outbox / notification_prefs / push_subscriptions", "The notification engine (migration 0029, FR-21): outbox rows with a (recipient, room, type) dedupe key, per-user channel prefs (email/push per type), and browser push endpoints. Immediate sends flush inline after the response; reminders drain opportunistically + via the daily cron."],
                ["room_rsvps", "Explicit RSVP (migration 0030, FR-22): own-rows-only RLS; the public count is denormalized onto rooms.rsvp_count; friend chips resolve viewer-scoped server-side. 'Attend' copy only ever attaches to the room."],
                ["friendships / user blocks", "Double opt-in friends with silent decline + blocking that severs the friendship and is invisible to the blocked (migrations 0031/0034, FR-23). No DMs."],
                ["profile_reports", "Listener reports on profiles (PRD-01/09 moderation), admin backstop tools alongside suspend/clear-avatar/clear-profile-text."],
                ["waitlist", "Pre-launch email capture (migration 0036): RLS on with NO anon policy (no address harvesting); the public POST /api/waitlist writes via service role, IP rate-limited, idempotent. Doubles as the launch list."],
                ["league_requests", "Free-text league/competition requests from the custom-room create page (migration 0037): service-role only, rate-limited, triaged by hand."],
                ["bug_reports / events", "Telemetry (migrations 0040/0041), both RLS service-role-only. bug_reports = the in-room bug reporter (triaged in /admin). events = an append-only product-event stream (room_view / listen_started / call_in_started / signup_completed / rsvp_created / client_error) powering /admin/insights (funnel, retention, per-room) + the /admin/diagnostics bug + client-error feed. Written fire-and-forget via lib/track.ts."],
                ["blocklist_domains / bans", "Moderation: link-domain blocklist + user/device bans."],
              ]}
            />
            <p className="text-[13px]">
              RLS highlights: <C>questions</C>/<C>talk_requests</C> readable only by author + the room
              hosts/admin; <C>message_flags</C> write-only for listeners; hidden chat/link bodies
              redacted from anon; <C>recordings</C> commentator/admin-only; <C>room_rsvps</C> own-rows
              only; <C>waitlist</C> unreadable by anon. Note: <C>tips</C>/<C>subscriptions</C> (the
              Stripe kind) appear in the spec but are not built (tipping deferred).
            </p>
          </Section>

          <Section id="realtime" title="Realtime channels (Ably, per room)">
            <Table
              head={["Channel", "Carries", "Publish"]}
              rows={[
                [<C key="a">room:{"{id}"}:chat</C>, "Messages + replies, votes, flags, hides; presence = watching count.", "Server only (API routes)"],
                [<C key="b">room:{"{id}"}:links</C>, "New links, vote updates, hides.", "Server only"],
                [<C key="c">room:{"{id}"}:control</C>, "Room state, clock events, markers, stats-tab push, widget aggregates, stat_overrides, broadcast_start, radio, features.", "Server only"],
                [<C key="d">room:{"{id}"}:private</C>, "Questions + talk-request status.", "Subscribe via commentator capability token; listeners write via API."],
                [<C key="e">room:{"{id}"}:user:{"{uid}"}</C>, "Per-viewer signals (e.g. talk-request resolution, call-in queue position).", "Server only"],
              ]}
            />
            <p>
              Client wiring lives in <C>components/room/RealtimeRoom.tsx</C> (the big orchestrator - every
              subscription, the reconnect rehydrate, and all room state). Server publish helper is{" "}
              <C>lib/ably.ts</C> (<C>channels</C> + <C>publish</C>). Tokens: <C>GET /api/ably/token</C>.
            </p>
          </Section>

          <Section id="api" title="API routes (all zod-validated)">
            <p>Every route validates input before touching the DB. Grouped by area:</p>
            <UL>
              <li>
                <b className="text-primary">Room lifecycle:</b> <C>/api/rooms</C> (POST{" "}
                <C>action:&quot;create&quot;</C> = commentator create from a fixture, FR-19.1;{" "}
                <C>action:&quot;create_custom&quot;</C> = host-set title + start time, optionally
                linked to a Sportmonks fixture via the suggest, else a synthetic fixture the daily
                matcher may resolve later; an immediate start opens the waiting room directly; plus
                open/start/end transitions), <C>DELETE /api/rooms/[id]</C> (host cancel),{" "}
                <C>/api/rooms/bulk-cancel</C>, <C>/api/rooms/[id]/cohost-invite</C> + <C>/cohost-respond</C>{" "}
                + <C>/leave</C> (FR-25), <C>/api/clock</C>, <C>/api/rooms/[id]/snapshot</C> (reconnect),{" "}
                <C>/api/listen</C> (audio-session start/heartbeat/stop),{" "}
                <C>/api/host-subscriptions</C> (season hosting).
              </li>
              <li>
                <b className="text-primary">Stream:</b> <C>/api/chat</C> (+ <C>/hide</C>, <C>/flag</C>,{" "}
                <C>/vote</C>), <C>/api/links</C> (+ <C>/vote</C>) - submit does server-side OG unfurl -
                (the emoji reaction channel + route were retired 2026-08-05).
              </li>
              <li>
                <b className="text-primary">Interaction:</b> <C>/api/questions</C>, <C>/api/talk</C> (+{" "}
                <C>/leave</C>), <C>/api/slider</C>, <C>/api/predictions</C>, <C>/api/polls</C>,{" "}
                <C>/api/ratings</C>, <C>/api/callers</C>, <C>/api/follow</C>,{" "}
                <C>/api/rooms/[id]/rsvp</C> (POST/DELETE, recomputes the denormalized count + schedules
                the reminder).
              </li>
              <li>
                <b className="text-primary">Profiles / social:</b> <C>/api/profile</C> (username/theme/
                about/socials), <C>/api/profile/avatar</C> (POST/DELETE image upload - see Security),{" "}
                <C>/api/profile/report</C>, <C>/api/profiles/[username]/card</C> (popover),{" "}
                <C>/api/commentator/upgrade</C> (terms-versioned self-serve role upgrade),{" "}
                <C>/api/friends/*</C> (request/respond/remove), <C>/api/blocks/[userId]</C>.
              </li>
              <li>
                <b className="text-primary">Notifications:</b> <C>/api/notification-prefs</C>,{" "}
                <C>/api/push-subscriptions</C>, <C>/api/unsubscribe</C> (signed one-click token).
              </li>
              <li>
                <b className="text-primary">Audio:</b> <C>/api/livekit/token</C> (role-scoped grants),{" "}
                <C>/api/recordings</C> (status, signed URLs, recut).
              </li>
              <li>
                <b className="text-primary">Match data:</b> <C>/api/stats/[fixtureId]</C> (Sportmonks
                proxy, 10s cache + coalescing + last-good), <C>/api/history/[fixtureId]</C> (standings/form),{" "}
                <C>/api/stats-tab</C> (commentator tab push), <C>/api/rooms/[id]/overrides</C> (commentator
                Info/lineup edits), <C>/api/fotmob/resolve</C> (player links), <C>/api/fixtures/sync</C>,{" "}
                <C>/api/fixtures/search</C> (commentator-gated suggest for custom rooms; 60s cache in{" "}
                <C>lib/fixtureSearch.ts</C>), <C>/api/league-requests</C> (free-text &quot;add this
                league&quot; box, rate-limited).
              </li>
              <li>
                <b className="text-primary">Admin / cron:</b> <C>/api/cron/daily</C> - THE single daily
                platform cron (Bearer <C>CRON_SECRET</C>; fans out to league-wide fixture sync,
                admin-game matching + cache-warm, no-show room expiry, subscription auto-create,
                notification drain, fan-score recompute). Plus <C>/api/admin/rooms</C>,{" "}
                <C>/api/admin/match-fixtures</C> (manual trigger), <C>/api/admin/ban</C> / <C>/purge</C> /{" "}
                <C>/blocklist</C> / <C>/suspend-commentator</C> / <C>/clear-avatar</C> /{" "}
                <C>/clear-profile-text</C>.
              </li>
              <li>
                <b className="text-primary">Infra / growth:</b> <C>/api/ably/token</C>,{" "}
                <C>/api/health</C>, <C>/api/waitlist</C> (public pre-launch email capture, IP-limited).
              </li>
            </UL>
            <p className="text-[13px]">
              Auth helpers in <C>lib/api.ts</C> (<C>requireParticipant</C>) + <C>lib/roles.ts</C> (
              <C>isAdmin</C>). Host-gated routes check{" "}
              <C>isRoomHost(service, userId, roomId) || isAdmin</C> - never{" "}
              <C>commentator_id</C> directly (co-hosts are equals).
            </p>
          </Section>

          <Section id="audio" title="Audio pipeline (LiveKit)">
            <UL>
              <li>
                <b className="text-primary">Broadcast:</b> one LiveKit room per match room. A host
                publishes mic → Web Audio delay node (self-delay 0–5s) → LiveKit; co-hosts are equal
                (either can run everything). Going on air requires a live mic.
              </li>
              <li>
                <b className="text-primary">Call-ins:</b> permission elevation on Accept; an ON AIR bar;
                Leave Air revokes instantly; 2-guest cap. Ending a call is neutral; problem callers are
                handled by commentator-only flags + reversible call-in blocks.
              </li>
              <li>
                <b className="text-primary">Watch-along sync:</b> listeners subscribe via WebRTC into a 90s
                Web Audio ring buffer (AudioWorklet) and play back at a chosen offset, so they can align our
                commentary to their own (often delayed) TV feed. The sync sheet has tap-to-calibrate, ±0.5s
                steppers, and per-session persistence. Volume runs through a Web Audio gain node (the only
                volume iOS Safari honours on the live path).
              </li>
              <li>
                <b className="text-primary">Radio mode:</b> a continuous room-composite HLS egress, played
                in a plain <C>&lt;audio&gt;</C> - background/lock-screen listening, no sync.
              </li>
              <li>
                <b className="text-primary">Recording:</b> the same room-composite egress also writes MP4/AAC
                to Supabase storage (Start→End Broadcast, disconnect-proof). On wrap, an ffmpeg job
                transcodes to MP3 and stream-copies per-segment cuts at marker offsets; downloads are signed
                URLs. Recordings are 100% the commentator&apos;s (no platform license).
              </li>
            </UL>
            <p className="text-[13px]">
              Code: <C>lib/livekit.ts</C>, <C>lib/egress.ts</C>, <C>lib/recording.ts</C>,{" "}
              <C>lib/markers.ts</C>, <C>components/room/audio/*</C>, <C>components/room/DownloadsPanel.tsx</C>.
              The iOS-Safari device matrix is the remaining certification gate.
            </p>
          </Section>

          <Section id="matchdata" title="Match-data pipeline (Sportmonks + Fotmob)">
            <UL>
              <li>
                <b className="text-primary">Stats / events / lineups:</b> <C>lib/stats.ts</C> normalizes a
                Sportmonks fixture into one client-facing shape (13 default + 24 extended stat bars, events
                timeline, lineups with formation positions, deeper xG/momentum/ratings). Served by{" "}
                <C>/api/stats/[fixtureId]</C> behind a 10s in-memory cache + in-flight coalescing + last-good.
                The client polls via <C>useFixtureStats</C> (60s idle / 15s near kickoff &amp; goals).
              </li>
              <li>
                <b className="text-primary">Pre-game Info + History:</b> venue/referee-crew/weather/team-news
                (<C>MatchInfoPanel</C>) + league table &amp; last-5 form from <C>lib/history.ts</C> (
                <C>/api/history</C>, 5-min cache). Weather wind is converted from Sportmonks m/s to mph.
              </li>
              <li>
                <b className="text-primary">Substitutions:</b> applied live from the events feed - the
                incoming player takes the outgoing player&apos;s pitch slot; the outgoing drops to the subs
                list with the minute.
              </li>
              <li>
                <b className="text-primary">Player links:</b> <C>lib/fotmob.ts</C> resolves each lineup
                player to their Fotmob profile (server-derives the name from the trusted lineup; cached in{" "}
                <C>player_fotmob</C>). Link-out only.
              </li>
              <li>
                <b className="text-primary">Cache-warming:</b> the daily matcher also warms a match-data
                snapshot per upcoming matched room (<C>fixture_stats_cache</C>) - a $0 fallback so a room
                stays populated before its first visitor / through an outage.
              </li>
              <li>
                <b className="text-primary">Commentator overrides:</b> the commentator can correct the Info +
                Line-up panels (venue/referee/weather/team-news, fix a name/number, move a player on-pitch /
                bench / out, add a missing player). Stored in <C>room_stat_overrides</C>, pushed live, merged
                onto the Sportmonks data client-side (<C>lib/statOverrides.ts</C>).
              </li>
            </UL>
            <p className="text-[13px]">
              <b className="text-primary">Coverage caveat:</b> the Sportmonks plan covers Premier League / FA
              Cup / Carabao Cup / 2. Bundesliga only. World Cup, internationals, and friendlies return no
              data - those rooms show &quot;Information coming soon&quot; until the plan is upgraded. The room
              still works fully (chat, audio) regardless.
            </p>
          </Section>

          <Section id="security" title="Auth, roles & security">
            <UL>
              <li>
                <b className="text-primary">Auth:</b> Supabase (magic link + OAuth). Three roles -
                listener / commentator / admin. Admins via <C>ADMIN_USER_IDS</C> env (granted at profile
                creation) or <C>npm run grant-role</C>.
              </li>
              <li>
                <b className="text-primary">RLS everywhere</b> (see Data model). Anon can read only public
                rows. All privileged writes use the service role inside an API route, after an explicit
                ownership/role check.
              </li>
              <li>
                <b className="text-primary">Rate limiting:</b> <C>lib/ratelimit.ts</C> - a soft in-memory
                per-instance limiter on open writes (listen-start, link-submit, votes, fotmob-resolve);
                chat/flag/talk keep per-user DB-window limits. A hard global limit would need Upstash/Redis
                (noted).
              </li>
              <li>
                <b className="text-primary">Anti-brigading:</b> vote/flag weighting in <C>lib/standing.ts</C>{" "}
                (established = good standing + ≥48h → full weight, else reduced). Sort modes
                (new/top/controversial) depend on it.
              </li>
              <li>
                <b className="text-primary">SSRF / link safety:</b> the link unfurler is hardened against
                redirect-based SSRF + DNS rebinding; a domain blocklist rejects unauthorized streams. The
                stats proxy is fixture-allowlisted (no client-supplied upstream URL). Link-preview
                thumbnails render through <C>/api/link-image</C> (first-party proxy, reuses the unfurl SSRF
                guard, refuses redirects + non-images) so a posted link&apos;s image host can&apos;t
                harvest listeners&apos; IPs.
              </li>
              <li>
                <b className="text-primary">Avatar uploads:</b> <C>/api/profile/avatar</C> is the ONLY
                write path (no free-text URL). Owner-only, 12/hr, 4MB cap (under Vercel&apos;s body
                limit), magic-byte sniff (PNG/JPEG/WebP only; SVG rejected), 30M-pixel decompression
                guard, then a <C>sharp</C> re-encode to a 256px WebP (strips metadata, neutralizes
                payloads) into the public <C>avatars</C> bucket. <C>next/image remotePatterns</C> is
                pinned to the Supabase Storage host (was any-https), and avatars render through the
                optimizer so a hostile host can&apos;t harvest viewer IPs.
              </li>
              <li>
                <b className="text-primary">Redirect safety:</b> <C>safeNextPath()</C> (
                <C>lib/redirect.ts</C>) sanitizes every <C>?next=</C> (sign-in intent carry-through, the
                auth callback) against open redirects + control-char smuggling.
              </li>
              <li>
                <b className="text-primary">Headers:</b> a CSP (strict frame-ancestors/object-src/base-uri,
                permissive media/transport so audio + realtime work) + signed-URL scoping for recordings (1h
                TTL, per-object, commentator/admin-only).
              </li>
            </UL>
            <p className="text-[13px]">
              The feature has been through repeated adversarial multi-agent review (the stats/overrides work
              specifically: 22 confirmed findings fixed across rounds, ending on a clean pass). See{" "}
              <C>docs/AUDIT*.md</C>.
            </p>
          </Section>

          <Section id="features" title="Feature tour">
            <H3>The room (the product)</H3>
            <p>
              <C>RealtimeRoom.tsx</C> orchestrates everything. Lifecycle: <b className="text-primary">waiting</b>{" "}
              (countdown to a commentator-set start; optional early chat/links) → <b className="text-primary">
              live</b> (on air; clock driven by the commentator; recording on) → <b className="text-primary">
              wrapped</b> (downloads appear). Desktop layout is stats LEFT 1/3 + a merged stream RIGHT 2/3;
              mobile uses tabs + a collapsible audio drawer.
            </p>
            <H3>The merged stream</H3>
            <p>
              Chat + links interleave into one feed with a per-device filter (all / chat / links).
              Reddit-style: deep threaded replies (collapsible, permalink overlay past depth ~4), up/down
              votes on every item, and sort modes (chronological / top / controversial) with a
              freeze-and-batch &quot;N new&quot; pill in ranked modes. In-stream widgets: score predictor
              (pre-game), half-time poll, player ratings (post-game), commentary↔discussion slider.
            </p>
            <H3>The stats panel</H3>
            <p>
              Tabs: Info / Stats / Events / Line-ups. Pre-game shows a single-column Info (history → team
              news → venue/referee/weather) + a soccer-pitch line-up view; the commentator can push a tab to
              everyone and edit the Info/Line-up data live (see Match-data pipeline).
            </p>
            <H3>The marketing site (Cloud Design)</H3>
            <p>
              Hybrid landing at <C>/</C> (honest state-aware hero + &quot;ON AIR&quot; preview card,
              how-it-works teaser, live/coming-up from real fixtures, a &quot;second screen&quot;
              differentiation section, FAQ, waitlist capture in empty states), <C>/matches</C>{" "}
              (date-grouped schedule + RSVP + share buttons), <C>/how-it-works</C> (listener guide),{" "}
              <C>/host</C> (role-aware: supply-side pitch for visitors/listeners, dashboard for
              commentators), <C>/about</C> (manifesto, real founder section, archetypal host cards,
              compliance FAQ). Trust posture is deliberately <em>honestly early</em> - no fabricated
              stats, hosts, or live events (front-end review 2026-07-05). SEO: robots + sitemap +
              Organization JSON-LD + per-room OG cards.
            </p>
            <H3>The commentator platform (PRDs 01–09)</H3>
            <p>
              Self-serve upgrade from <C>/settings</C> (versioned terms acceptance; admin suspend as
              backstop). Create a room in two inputs from <C>/host/new</C>, or a{" "}
              <b className="text-primary">custom room</b> for any unlisted game (host-set title +
              start, now or later, with a Sportmonks suggest that links covered matches for live
              stats; unlinked rooms show &quot;coming soon&quot; stats + a league-request box);
              one-click <b className="text-primary">season hosting</b> auto-creates a room per
              fixture; invite one equal <b className="text-primary">co-host</b>; cancel with
              RSVP-holder notifications.
              Rooms live at immutable slugs; profiles at root <C>/{"{username}"}</C> with uploads,
              about/socials, fan score, and upcoming rooms. Listeners follow hosts, RSVP
              (&quot;Count me in&quot;), add friends (double opt-in, blockable), and get batched
              email/push notifications with one-click unsubscribe.
            </p>
            <H3>Anytime (discussion) rooms + /creators (2026-07-14)</H3>
            <p>
              Rooms are no longer match-only (migration <C>0038</C>). A room has a{" "}
              <C>kind</C> (<C>match</C> | <C>discussion</C>): a discussion room owns a free-text{" "}
              <C>title</C>, has a nullable <C>fixture_id</C>, and an optional stats-only{" "}
              <C>linked_fixture_id</C> (a game it is &quot;watching&quot; - kept separate from
              identity so the linked match&apos;s schedule never drives the room). Helpers{" "}
              <C>roomTitle()</C> / <C>statsFixtureId()</C> in <C>lib/rooms.ts</C> are the seam every
              fixture-name / stats-source read goes through. Create via <C>CustomRoomForm</C>&apos;s
              Match/Discussion toggle (POST <C>create_discussion</C>; never mints a synthetic
              fixture). The room UI gates on <C>kind</C>: no linked game -&gt; title header,
              full-width chat, no scoreboard/stats (desktop + mobile); linked -&gt; the linked
              game&apos;s stats in the normal panel. Discussion rooms broadcast in <C>pregame</C>
              (already in the audio/call-in open-states); ClockControls hidden. Discovery: a
              &quot;Rooms right now&quot; strip on <C>/matches</C> (<C>loadDiscussionRooms</C> +{" "}
              <C>DiscussionStrip</C>). New marketing page <C>/creators</C> (podcasters).{" "}
              <b className="text-primary">Gotcha</b> (migration <C>0039</C>): <C>linked_fixture_id</C>{" "}
              must NOT be a real FK - a 2nd rooms-&gt;fixtures relationship makes every{" "}
              <C>fixture:fixtures(...)</C> embed ambiguous (PGRST201) and 500s the app.
            </p>
            <H3>Admin</H3>
            <p>
              <C>/admin</C> (admin-gated): create a room for any game from team names + kickoff; &quot;Run
              match check&quot; to resolve it to Sportmonks immediately; the{" "}
              <b className="text-primary">Insights dashboard</b> (<C>/admin/insights</C> - registrations,
              activity, listening time, hosts, signup funnel, retention, per-room analytics, 30-day
              growth); <b className="text-primary">Diagnostics</b> (<C>/admin/diagnostics</C> - bug
              reports + client errors with full device/environment info); and a built-in user guide.
              See <C>components/admin/</C>.
            </p>
            <p className="mt-2">
              <b className="text-primary">Send test email</b> (<C>/api/admin/test-email</C>): fires one
              email through <C>sendEmail()</C> and returns Resend&apos;s raw verdict (sent / skipped /
              rejected) plus a redacted config snapshot (<C>hasApiKey</C> boolean + the <C>EMAIL_FROM</C>{" "}
              header - never the key value). Use it to verify the Resend domain/key end-to-end after a
              config change without triggering a real RSVP/cancel. Blank recipient = the admin&apos;s own
              account email. Failed outbox rows also record the reason in{" "}
              <C>notifications_outbox.last_error</C>.
            </p>
          </Section>

          <Section id="status" title="Build status (what's real vs deferred)">
            <Table
              head={["Area", "State"]}
              rows={[
                ["Phases 1–8 (foundation, auth, chat/links/mod, room lifecycle, audio, sync/clock, stats, recording)", <span key="a" className="font-semibold text-green">Code-complete + verified</span>],
                ["Phase 9a (widgets) + 9d (listener metrics) + Phase 10 (functional hardening) + Phase 11 (merged threaded stream, vote sorting, pre-game history) + admin rooms + stats enrichment + commentator editing + Fotmob + cache-warming", <span key="b" className="font-semibold text-green">Done</span>],
                ["Cloud Design visual overhaul: dark-default token system, Anton/Hanken/Space Mono, marketing pages, room restructure (desktop + mobile), reactions, call-in queue, locked type scale + gold split", <span key="c" className="font-semibold text-green">Done</span>],
                ["Commentator Platform Epic PRDs 01–09 (self-serve commentators, root profiles, slugs + co-hosts, season subscriptions, notifications, RSVPs, friends/blocks, fan score, profile cards) - migrations 0026–0035", <span key="d" className="font-semibold text-green">Done + deployed</span>],
                ["Avatar image uploads (sharp pipeline) + front-end review pass (honest trust signals, funnel, mobile nav, /host landing, SEO, waitlist, room sharing) - migration 0036", <span key="e" className="font-semibold text-green">Done + deployed (2026-07-05)</span>],
                ["Notification SENDING (email + push)", <span key="f" className="font-semibold text-red">Infra built; no-ops until RESEND_API_KEY / EMAIL_FROM / VAPID keys are set</span>],
                ["Stripe tipping (Phase 9b/9c)", <span key="g" className="font-semibold text-red">Deferred (no Stripe dep or routes yet)</span>],
                ["iOS Safari audio certification (device matrix)", <span key="h" className="font-semibold text-red">Pending founder devices</span>],
                ["Favicon + final name (brand.ts rename)", <span key="i" className="font-semibold text-red">Pending final branding</span>],
              ]}
            />
            <p className="text-[13px]">
              <C>docs/PHASES.md</C> is the living checklist with a detailed deviation log - the most accurate
              status source.
            </p>
          </Section>

          <Section id="telemetry" title="Telemetry - current state & where to add it">
            <p>
              This is the main reason you&apos;re here, so it gets the most detail.
            </p>
            <H3>What exists today</H3>
            <UL>
              <li>
                <b className="text-primary">Product-event stream (migration 0041):</b> the{" "}
                <C>events</C> table (append-only, RLS service-role-only) written by{" "}
                <C>POST /api/events</C> via <C>lib/track.ts</C> (
                <C>track(event, {"{ roomId, props }"})</C>, fire-and-forget sendBeacon/keepalive).
                Instrumented today: <C>room_view</C> / <C>listen_started</C> / <C>call_in_started</C>{" "}
                / <C>signup_completed</C> / <C>rsvp_created</C> / <C>client_error</C>. Surfaced in the{" "}
                <C>/admin/insights</C> dashboard - signup funnel, retention, per-room analytics (peak
                concurrent), 30-day growth, event counts (<C>lib/db/adminInsights.ts</C>).
              </li>
              <li>
                <b className="text-primary">Audio sessions:</b> <C>listener_segments</C> (one row per
                listen session: room, user-or-anon, mode live/radio, start/heartbeat/end), written by{" "}
                <C>/api/listen</C>. Query pack + <C>npm run metrics</C> in <C>docs/METRICS.md</C>.
              </li>
              <li>
                <b className="text-primary">Client-side error capture (2026-08-05):</b>{" "}
                <C>ClientErrorReporter</C> (mounted app-wide in <C>app/layout.tsx</C>) beacons uncaught{" "}
                <C>error</C> + <C>unhandledrejection</C> events - message, stack, path, the{" "}
                <C>user-agent</C>, and a device/environment snapshot (viewport vs screen, pixel ratio,
                network, memory, cores, language, platform) - to <C>/api/events</C> as event{" "}
                <C>client_error</C> (deduped + capped per session). Read them on the{" "}
                <C>/admin/diagnostics</C> page (parsed device + full context per occurrence). A
                live-test debugging surface, NOT a hosted error service (no source-mapped stacks, no
                alerting).
              </li>
              <li>
                <b className="text-primary">In-app bug reporter (migration 0040):</b> a room widget
                (<C>BugReporter</C>) → <C>bug_reports</C> (RLS service-role-only), triaged open/closed
                on <C>/admin/diagnostics</C>. Short-term testing tool.
              </li>
              <li>
                <b className="text-primary">Everything else is implicit in the DB:</b> chats, votes,
                links, widget responses, follows, friendships, RSVPs, waitlist, notification outbox,
                and talk requests are all queryable directly.
              </li>
            </UL>
            <H3>High-value instrumentation points</H3>
            <UL>
              <li>
                <b className="text-primary">Server-side errors + a hosted service.</b> Client errors
                are now captured (<C>client_error</C> events); the gap is server-side. Wire a hosted
                error service (Sentry et al.) into the <C>error.tsx</C> / <C>global-error.tsx</C>{" "}
                boundaries AND every API route&apos;s <C>catch</C> (they fail soft with structured
                responses - add capture there) for source-mapped stacks + alerting.
              </li>
              <li>
                <b className="text-primary">API route timing/counters.</b> A thin <C>withTelemetry</C> wrapper
                (or <C>middleware.ts</C>) around routes gives latency + error rate per endpoint. Watch the hot
                ones: <C>/api/chat</C>, the vote routes, <C>/api/stats/[fixtureId]</C>, <C>/api/fotmob/resolve</C>.
              </li>
              <li>
                <b className="text-primary">Sportmonks budget.</b> The stats/history/cache-warming paths all
                hit a rate-limited vendor plan. Count upstream calls (and cache hit/miss) to stay under the
                limit and to size the plan. The 10s cache + coalescing already lives in <C>lib/stats.ts</C> -
                instrument around it.
              </li>
              <li>
                <b className="text-primary">Realtime health.</b> <C>RealtimeRoom</C> already tracks connection
                state (<C>conn</C>), reconnects, presence (watching count), and rehydrate runs - emit those as
                metrics for room reliability.
              </li>
              <li>
                <b className="text-primary">Audio QoE.</b> The sync engine knows offset, buffer depth,
                technical-difficulties events, and listen mode. These are the metrics that actually predict
                churn for this product - surface them (extend <C>listener_segments</C> or a sibling table).
              </li>
              <li>
                <b className="text-primary">Engagement events.</b> If you want funnels (join → listen → chat →
                vote → follow), add a lightweight event emit at the API layer; the DB rows give you the
                backfill.
              </li>
              <li>
                <b className="text-primary">Web Vitals + Vercel.</b> <C>@vercel/analytics</C> +{" "}
                <C>@vercel/speed-insights</C> are near-zero-effort drop-ins; Next&apos;s <C>useReportWebVitals</C>{" "}
                covers LCP/CLS/INP.
              </li>
            </UL>
            <H3>Suggested shape</H3>
            <p>
              Add one <C>lib/telemetry.ts</C> facade (server + client) so the provider is swappable, route all
              emits through it, and respect the existing privacy model: anonymous listeners exist (
              <C>user_id</C> null), so anything user-scoped needs a consent story and must not leak across the
              RLS boundary. Keep heavy aggregation out of the request path (the listener-metrics pattern -
              cheap writes, a scheduled sweep - is the model to copy).
            </p>
          </Section>

          <Section id="env" title="Environment & deployment">
            <H3>Environment variables</H3>
            <p>
              <C>.env.example</C> is the source of truth; <C>.env.local</C> for dev, mirrored into Vercel.
              Categories:
            </p>
            <UL>
              <li>
                <b className="text-primary">Supabase:</b> <C>NEXT_PUBLIC_SUPABASE_URL</C>,{" "}
                <C>NEXT_PUBLIC_SUPABASE_ANON_KEY</C>, <C>SUPABASE_SERVICE_ROLE_KEY</C>.
              </li>
              <li>
                <b className="text-primary">Ably:</b> <C>ABLY_API_KEY</C> (server-side token minting).
              </li>
              <li>
                <b className="text-primary">LiveKit:</b> API key/secret + URL, plus the S3-compatible storage
                creds for egress (recording bucket).
              </li>
              <li>
                <b className="text-primary">Sportmonks:</b> <C>SPORTMONKS_API_TOKEN</C>, <C>SPORTMONKS_BASE</C>.
              </li>
              <li>
                <b className="text-primary">Notifications:</b> <C>RESEND_API_KEY</C> + <C>EMAIL_FROM</C>{" "}
                (email - <C>lib/notify/email.ts</C> logs + no-ops until both are set),{" "}
                <C>NEXT_PUBLIC_VAPID_PUBLIC_KEY</C> / <C>VAPID_PUBLIC_KEY</C> / <C>VAPID_PRIVATE_KEY</C> /{" "}
                <C>VAPID_SUBJECT</C> (web push), <C>NEXT_PUBLIC_SITE_URL</C> (absolute links in
                emails/push).
              </li>
              <li>
                <b className="text-primary">Ops:</b> <C>ADMIN_USER_IDS</C> (comma-list),{" "}
                <C>CRON_SECRET</C> (Bearer for the daily platform cron), <C>NEXT_PUBLIC_APP_URL</C>{" "}
                (metadataBase / sitemap / robots), <C>DEV_DOCS_PASSWORD</C> (Basic-auth gate for this
                page, enforced in <C>middleware.ts</C>).
              </li>
            </UL>
            <H3>Deployment</H3>
            <UL>
              <li>Vercel, auto-deploy on push to <C>main</C> (production: arseradio.com).</li>
              <li>
                <b className="text-primary">Migrations run BEFORE the code that needs them</b> - DB is kept
                ahead of code and back-compatible. <C>npm run migrate</C> (via the session pooler; the direct
                connection is IPv6-only).
              </li>
              <li>
                One Vercel cron in <C>vercel.json</C>: <C>/api/cron/daily</C> at 06:00 UTC (needs{" "}
                <C>CRON_SECRET</C>) - the single entry point that fans out to fixture sync, admin-game
                matching + cache-warm, no-show expiry, subscription auto-create, notification drain, and
                fan-score recompute (everything fits Vercel Hobby&apos;s once-daily crons by design).
              </li>
              <li>
                <b className="text-primary">Before every broadcast: <C>npm run preflight</C></b> - the
                match-day checker. Where <C>npm run smoke:prod</C> asks &quot;is the platform configured&quot;,
                preflight asks &quot;is TONIGHT going to work&quot;: migrations on disk vs applied, the live{" "}
                <C>accept_talk_request</C> cap read from the function body, the deployed commit vs{" "}
                <C>origin/main</C>, env presence, Ably + LiveKit + Storage credentials, and the whole stats
                chain for the actual room (fixture linked → Sportmonks reachable → real data, not the zeros
                placeholder and not a stale cache). Exits non-zero on any blocker. Flags:{" "}
                <C>--room &lt;slug&gt;</C>, <C>--url &lt;base&gt;</C>, <C>--quick</C>.
              </li>
              <li>
                <b className="text-primary">The native-binary probes live IN the routes that use them</b> -{" "}
                <C>/api/recordings?probe=ffmpeg</C>, <C>/api/rooms?probe=ffmpeg</C> (the End Broadcast path
                that actually produces recordings) and <C>/api/profile/avatar?probe=sharp</C>, all admin-only.{" "}
                <C>outputFileTracingIncludes</C> is keyed PER ROUTE, so a probe in its own route would need
                its own ~80MB copy and would still prove nothing about the bundle that spawns ffmpeg. Both
                binaries are always present locally and have each failed only on Vercel (the Linux{" "}
                <C>@img/sharp-libvips-linux-x64</C> split, and the recordings ENOENT), so in-situ is the only
                truthful test. Each probe RUNS the binary rather than stat-ing it.
              </li>
              <li>
                <C>/api/health?probe=sportmonks&amp;fixture=&#123;id&#125;</C> (admin-only, opt-in, one metered
                call) asks Sportmonks with <b className="text-primary">the deployment&apos;s</b> token.{" "}
                <C>getFixtureStats</C> serves last-good from memory forever on error, so a warm lambda returns
                a healthy-looking payload long after the token was revoked, and checking from a laptop only
                proves the laptop&apos;s token.
              </li>
              <li>
                <b className="text-primary">Match Facts</b> (Sportmonks add-on, 2026-08-19) -{" "}
                <C>lib/matchFacts.ts</C> fetches via{" "}
                <C>/fixtures/&#123;id&#125;?include=matchFacts</C>, which returns the whole set in one
                call (the response key is lowercase <C>matchfacts</C>; <C>/match-facts</C> pages at 25).
                Only rows carrying <C>natural_language</C> are shown, roughly a quarter of them: the rest
                are raw <C>data</C> blobs keyed to a <C>type_id</C> lexicon we don&apos;t have. Facts are
                generated close to kickoff, so an empty set is normal, and <C>emptyReason</C> keeps that
                distinct from a fixture with no <C>sportmonks_fixture_id</C>, which will never have any.
                Surfaced as a host-only desktop tab in the room and at <C>/admin/match-facts</C>.
              </li>
            </UL>
            <H3>Run it locally</H3>
            <p>
              <C>npm install</C> → fill <C>.env.local</C> → <C>npm run migrate</C> → <C>npm run dev</C>.
              Verification scripts: <C>npm run metrics</C>, the <C>test:*</C> unit checks, and the{" "}
              <C>smoke*</C> integration scripts (see <C>package.json</C>). Note: there is no Jest/Vitest test
              runner - &quot;tests&quot; are standalone <C>tsx</C> scripts.
            </p>
          </Section>

          <Section id="conventions" title="Conventions & gotchas">
            <UL>
              <li>Server components by default; <C>&quot;use client&quot;</C> only where interactivity needs it.</li>
              <li>All Supabase access through <C>lib/db/</C> helpers; no inline queries in components.</li>
              <li>Every API route validates input with zod before the DB.</li>
              <li>
                Design tokens are CSS variables in <C>app/globals.css</C> (Cloud Design system:{" "}
                <C>--bg-base/surface/raised</C>, <C>--red</C>, <C>--gold</C> (AA text gold, dark
                olive in light) vs <C>--gold-bright</C> (vivid decorative fills only), <C>--line</C>,{" "}
                <C>--text-primary/secondary</C>); Tailwind references them.{" "}
                <b className="text-primary">Dark is the default theme</b>; light is first-class parity.
                Type: the <C>.display</C> class = Anton (uppercase, weight 400 - NEVER on body text or
                tabular-nums); the locked modular scale is <C>.t-hero/.t-h2/.t-h3/.t-title/.t-lead</C>{" "}
                (fluid clamp - use these, not <C>text-[NNpx]</C>); <C>--section-y</C> for section rhythm.
                Tabular numerals on anything that ticks.
              </li>
              <li>Brand strings only from <C>lib/brand.ts</C> (rename pending; tagline carries the category stance).</li>
              <li>
                Copy rules travel with every string: no em-dash, no &quot;watch the match with us&quot;
                framing (their stream, our audio), &quot;attend&quot; = the room. See Non-negotiables 7–8.
              </li>
              <li>
                <b className="text-primary">Gotcha:</b> running <C>next build</C> while <C>next dev</C> is
                running corrupts the shared <C>.next</C> cache (missing vendor chunks). Stop dev before
                building, or use separate checkouts.
              </li>
              <li>
                <b className="text-primary">Gotcha:</b> Postgres <C>numeric</C> serializes as a JSON string -
                coerce vote <C>score</C> with <C>Number()</C> at boundaries.
              </li>
              <li>
                Process: one phase at a time (<C>docs/PHASES.md</C>); commit per working slice; the decision
                log in <C>docs/DECISIONS.md</C> records assumed/founder-confirmed choices.
              </li>
            </UL>
          </Section>

          <Section id="gaps" title="Known gaps / TODO">
            <UL>
              <li>
                <b className="text-primary">Notification sending is keyed off:</b> set{" "}
                <C>RESEND_API_KEY</C> + <C>EMAIL_FROM</C> (domain not picked yet) and generate the VAPID
                keypair to turn the built engine on. Until then emails log to console and push is
                unavailable.
              </li>
              <li>
                <b className="text-primary">Tipping (Stripe)</b> - designed (10% platform fee placeholder,
                listener picks the recipient host, no payout splitting) but not built.
              </li>
              <li>
                <b className="text-primary">Google OAuth:</b> the sign-in button ships with a friendly
                email fallback on failure - confirm the Google provider is actually enabled in the
                Supabase dashboard.
              </li>
              <li>
                <b className="text-primary">iOS Safari audio cert</b> - the device matrix (locked-screen radio
                + sync) is the outstanding gate before a real audio session.
              </li>
              <li>
                <b className="text-primary">Favicon</b> - none yet (blank tab icon), deliberately awaiting
                the final logo design. Add <C>app/icon.svg</C> when it lands.
              </li>
              <li>
                <b className="text-primary">Hard rate limits</b> - current limiter is per-lambda-instance;
                move the bucket to Upstash/Redis for a global limit.
              </li>
              <li>
                <b className="text-primary">CRON_SECRET</b> must be set in Vercel for the daily platform
                cron (sync, matching, expiry, subscriptions, notification drain, fan score) to run.
              </li>
              <li>
                <b className="text-primary">Legal placeholders</b> in <C>docs/LEGAL_PAGES.md</C> must be filled
                before public launch.
              </li>
              <li>
                <b className="text-primary">Deferred product bets</b> (founder-approved, waiting on
                assets): the hero card playing a real fan-audio clip (once a clip exists), an interactive
                sync demo, an always-on demo room.
              </li>
            </UL>
          </Section>

          <Section id="dig" title="Where to dig in">
            <UL>
              <li><C>CLAUDE.md</C> (repo root) - the brief + golden rules. Start here. The decision log is <C>docs/DECISIONS.md</C>.</li>
              <li><C>docs/PHASES.md</C> - living build status + deviation log (most accurate).</li>
              <li><C>docs/ARCHITECTURE.md</C> - the spec (note: drifts ahead of code in a few places).</li>
              <li><C>docs/PRD.md</C> - product requirements + acceptance criteria.</li>
              <li><C>docs/DESIGN.md</C> - tokens, components, clock/state rules.</li>
              <li><C>docs/METRICS.md</C> - the listener-metrics query pack (your telemetry baseline).</li>
              <li><C>docs/RUNBOOK.md</C> + <C>docs/AUDIT*.md</C> - ops + security audits.</li>
              <li>
                Code entry points: <C>components/room/RealtimeRoom.tsx</C> (the room),{" "}
                <C>lib/stats.ts</C> + <C>components/StatsPanel.tsx</C> (match data),{" "}
                <C>lib/clock.ts</C> (the clock), <C>lib/ably.ts</C> (transport).
              </li>
            </UL>
            <p className="pt-2 text-[13px] text-secondary">
              This page is written by hand, not auto-synced - if the build moves, update{" "}
              <C>app/(app)/dev-docs/page.tsx</C> (last refresh 2026-08-05 (late)). It&apos;s <C>noindex</C> and
              behind HTTP Basic auth (<C>DEV_DOCS_PASSWORD</C> in <C>middleware.ts</C>).
            </p>
          </Section>
        </main>
      </div>
    </div>
  );
}
