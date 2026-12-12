# CLAUDE.md - Arseradio

Arseradio (formerly FanCast, briefly Redub Radio) is a live fan-commentary platform for football. A fan commentator broadcasts live audio for Arsenal matches; listeners watch their own TV/stream and get chat, live stats, a curated links feed, questions, call-ins, and a sync system that aligns commentary to their own feed. Full spec lives in `docs/`.

## Golden rules (never violate)

1. **Audio only, never the broadcast.** The platform must never transmit, embed, proxy, or link-unfurl-into-playback any match video or broadcast audio. This is the legal foundation of the entire product. No exceptions, including "just for testing."
2. **One phase at a time.** Work only on the current phase in `docs/PHASES.md`. Do not build ahead, do not refactor completed phases without being asked. Check boxes as acceptance criteria pass.
3. **iOS Safari is the certification gate** for all audio features. A feature is not done until it works there.
4. **Mobile-first.** Build the stacked mobile layout first, expand to the three-column desktop.
5. **DB is the source of truth, Ably is transport.** Every write goes through an API route that validates, persists to Supabase, then publishes to Ably. Clients must be able to reconstruct room state from the DB after reconnect.
6. **Never tick the clock over the wire.** Clock and room state are event-sourced (`clock_events`); clients render the running clock locally. See `docs/ARCHITECTURE.md`.
7. **Brand strings live in one config.** All user-facing brand strings, email sender names, and file-naming templates come from `lib/brand.ts` (`name` "Arseradio" - no short form, `shortName` === `name`; two-tone uppercase logo via `logoParts` ARSE/RADIO; `wordmark`, `domain`). Never hardcode the brand name in components.

## Stack (decided, do not re-litigate)

Next.js (App Router) + TypeScript strict + Tailwind on Vercel. Supabase (Postgres + Auth + Storage, RLS everywhere). LiveKit Cloud for audio (WebRTC + HLS egress + recording). Ably for chat/control channels. Sportmonks (v3 football) for match data. Stripe for tipping. Resend for email. Full rationale in `docs/ARCHITECTURE.md`.

## Conventions

- App Router with route groups: `(marketing)` for static pages, `(app)` for the product.
- Server components by default; client components only where interactivity demands.
- All Supabase access through `lib/db/` helpers; no inline queries in components.
- API routes in `app/api/`; every route validates input with zod before touching the DB.
- Design tokens are CSS variables defined once (`app/globals.css`) per `docs/DESIGN.md`; Tailwind references the variables. Both themes ship with every component.
- Tabular numerals (`font-variant-numeric: tabular-nums`) on anything that ticks: clock, score, stats, counts.
- Commit per working feature slice with a plain message. No giant commits at phase end.
- Tests: unit-test pure logic (clock derivation, sync offset math, flag weighting, marker merging, segment boundary computation). Don't chase UI coverage in MVP.

## Standing rules from the decision log

The full log, with dates, reasons and measurements, is `docs/DECISIONS.md`. **Search it for the area you are about to change before you change it.** The newest entry wins. This section is only what applies every day.

**Words**
- No em dashes anywhere: not in the app, the docs, commit messages or code comments you write.
- Always "match", never "game". The episode names PRE-GAME and POST-GAME are the only exception.
- "Attend" only ever attaches to the room, never the match. Every attendance string comes from `lib/strings/attendance.ts`.
- Never imply we show, stream or broadcast the match, or that we are official. "Watch" only ever means the user's own stream. No crests, kits, player or broadcast imagery.
- Never an invented number. Real data, or leave it out. Listener counts are shown to the host only.
- Labels say "host", not "gantry" (old names in code identifiers are fine).

**Looks**
- The design system is the "Matchday Programme" look in `docs/DESIGN.md`: paper, ink, one deep red, square corners, no shadows or gradients. `--red` is for text and borders and brightens in dark; solid fills use `--red-fill` with `--on-red`. Light is the default theme.

**Data and access**
- `.env.local` points at the SAME database as the live site. A test row is visible to real visitors, and `npm run migrate` changes production the moment it runs. Migrations live in `db/migrations`, numbered, forward only; apply one before deploying code that needs it.
- Every host check goes through `isRoomHost(userId, roomId)`. Co-hosts are equals; there is no primary host. Every "leave characters out" check goes through `isCharacter()` or `public.is_character()`.
- PostgREST embeds need explicit FK hints (`profiles!<fk_name>`). A second foreign key between two tables breaks every unhinted embed between them, which once took the site down.
- Room slugs are immutable. Discussion rooms have no fixture: use `roomTitle()` and `statsFixtureId()` from `lib/rooms.ts`, never `room.fixture` directly.
- Votes are weighted by standing; a vote on your own message or question counts for nothing. Deleted and hidden messages leave the fan score.
- Wrapped is one-way. Extra time is retired.

**Audio (the parts that broke live shows)**
- Never `track.attach()` the sync path's keep-alive element: LiveKit unmutes every element it knows and listeners hear an echo.
- Never await `AudioContext.resume()` without a time limit: outside a tap it can hang for ever. Never trust a context that is not "running": it publishes digital zero with no error.
- With self-delay off the raw mic is published, with no Web Audio in the path. Hosts skip the listener sync graph.
- A call-in's mic permission is taken during the request tap, because the automatic start after the host accepts has no user gesture.
- One account is on air from one device. The LiveKit identity is `{accountId}#{nonce}`; resolve it with `identityUserId()`.
- Audio never starts by itself on a page that has not been visible yet.
- Anything that could give a goal away follows the listener's sync delay (`lib/syncDelay.ts`). Hosts see real time.

**Recording and hosting limits**
- Vercel Hobby: functions die at 300s without a trace, crons run once a day. Supabase Free: 50 MB an object, 1 GB in all.
- Recordings are built from the 1-second radio segments. Files are deleted after 7 days; the recordings row stays for good. Never purge segments at End Broadcast.
- `outputFileTracingIncludes` keys are bare page paths (`/api/recordings`, no `/route`), or the native binary silently goes missing in production.
- `npm run preflight` about 30 minutes before a show. It must never change or trigger anything, apart from its two throwaway probes.

**Room characters**
- The rules are FR-27 in `docs/PRD.md`; every threshold is in `lib/characterConfig.ts`. They never vote, never count toward any number and never claim to be a real person. They stop the moment the broadcast ends.

**Decided against, do not build or suggest again**
- Dump button or broadcast delay for callers, chat pin and mute, emoji reactions, hosting our own podcast feed (Spotify hosts it), kit-of-the-day colours, DMs, fabricated activity of any kind.

## Where things are specified

- Requirements and acceptance criteria: `docs/PRD.md`
- Data model, channels, routes, audio pipeline: `docs/ARCHITECTURE.md`
- Tokens, components, clock/state rules: `docs/DESIGN.md`
- Build order and current status: `docs/PHASES.md`
- Every decision and why: `docs/DECISIONS.md`
- Content for /guidelines, /terms, /privacy, consent copy: `docs/LEGAL_PAGES.md`

## When the spec is silent

Make the smallest reasonable choice, add it to `docs/DECISIONS.md` with status "Assumed", and continue. Ask the founder only when a choice is user-visible and hard to reverse (payments, data retention, anything touching the golden rules).
