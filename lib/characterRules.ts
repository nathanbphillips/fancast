import { CHARACTER_CONFIG, type CharacterConfig } from "@/lib/characterConfig";

/**
 * The rules check every room-character message passes before it is saved
 * (FR-27.9, 27.2, 27.5). Pure, unit-tested in scripts/characters-test.ts.
 * A failed message is DROPPED, never rewritten (founder spec), so the checks
 * lean strict: a false drop costs one line of chat, a false pass could
 * break a copy rule or a guideline. The model is also told these rules; this
 * is the backstop, not the only line of defence.
 */

export type RulesContext = {
  /** every number that appears in the room's stats payload or the mood
   *  snapshot (as written, e.g. "2", "61", "0.85"); anything else is invented */
  allowedNumbers: ReadonlySet<string>;
  /** raw Bluesky post texts from this tick's batch, if any: used only to catch
   *  a quoted or closely paraphrased post, then discarded with the batch */
  sourceTexts?: readonly string[];
};

export type RulesResult = { ok: true } | { ok: false; reason: DropReason };

export type DropReason =
  | "empty"
  | "too_long"
  | "em_dash"
  | "link"
  | "handle"
  | "quoted_post"
  | "invented_number"
  | "betting"
  | "injury"
  | "abuse"
  | "streams_or_shows_match"
  | "official_ties"
  | "says_game"
  | "attend"
  | "real_life"
  | "bot_talk";

const LINK = [
  /https?:\/\//i,
  /\bwww\./i,
  /\b[a-z0-9-]+\.(com|co\.uk|uk|net|org|io|app|tv|ly|me|be|gg|social|xyz|info)\b/i,
];
// @handles and bare Bluesky domains; threaded replies need no @mentions
const HANDLE = [/(^|[^\w])@[\w.-]{2,}/, /\b[\w-]+\.bsky\.social\b/i];

// "punt it long" is football, so punt/punter are not on the list
const BETTING = /\b(bet|bets|betting|bettor|odds|odds-on|bookies?|bookmakers?|acca|accumulator|wager|each[- ]way)\b/i;
// "knock it about" is football; only "took/has a knock" is an injury guess
const INJURY = /\b(injur(y|ies|ed)|hamstring|groin|ankle|knee|calf|concussion|acl|fitness test|(took|takes|has|had) a knock|strain(ed)?|pulled up|limping|stretchered)\b/i;
// conservative list: insults aimed at people, slurs and the worst swears.
// "a disgrace of a performance" is football; calling a person one is not.
// ("bent" is left out: "bent it into the corner" is a shot, not an insult)
const ABUSE = /\b(idiot|moron|clown|muppet|scum|scumbag|cheat|cheats|cheating|corrupt|retard\w*|wanker|twat|prick|c[u*]nt|f[u*]ck\w*|sh[i*]t\w*|bastard|dickhead|knobhead|div|spastic|spaz)\b/i;
// never imply the platform shows or streams the match
const STREAMS = /\b(stream\w*|livestream\w*|feed link|watch (it |the match )?(here|on (this|the) (app|site)))\b/i;
// never imply official ties ("officials" = referees, allowed)
const OFFICIAL = /\b(official|officially|partnered|sponsored by|in partnership)\b/i;
const GAME = /\bgames?\b/i;
const ATTEND = /\battend(s|ed|ing|ance)?\b/i;
// 27.2 no life story, never claim to be a real person
const REAL_LIFE = [
  /\bmy (wife|husband|partner|girlfriend|boyfriend|kids?|son|daughter|mum|mom|dad|brother|sister|family|job|boss|work|mate|mates)\b/i,
  /\b(i live|i'm from|i am from|where i live|my town|my city)\b/i,
  /\b(i'?m|i am|we'?re|we are) (at|in) (the )?(ground|stadium|emirates|pub|away end)\b/i,
  /\b(season ticket|i was there|been going since|at the match)\b/i,
  /\b(i'?m|i am) (a )?(real|human|actual) (person|fan|human)\b/i,
];
const BOT_TALK = /\b(bot|bots|ai|a\.i\.|artificial intelligence|language model|chatgpt|claude|automated)\b/i;

/** consecutive-word overlap with a source post: 6+ words in a row = quoted */
const QUOTE_RUN = 6;
function words(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);
}
function sharesRun(body: string, source: string, run = QUOTE_RUN): boolean {
  const b = words(body);
  if (b.length < run) return false;
  const src = ` ${words(source).join(" ")} `;
  for (let i = 0; i + run <= b.length; i++) {
    if (src.includes(` ${b.slice(i, i + run).join(" ")} `)) return true;
  }
  return false;
}

// spelled-out numbers count too ("thirteen shots" must be in the stats).
// "one" is left out: "the one to watch" is not a number.
const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};
const NUMBER_WORD_RE = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b`, "gi");

/** numbers in the body, digits or words: "2-1" gives "2" and "1", "61%"
 *  gives "61", "thirteen" gives "13" */
export function numbersIn(text: string): string[] {
  const digits = (text.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => n.replace(/^0+(?=\d)/, ""));
  const words = (text.match(NUMBER_WORD_RE) ?? []).map((w) => String(NUMBER_WORDS[w.toLowerCase()]));
  return [...digits, ...words];
}

export function checkCharacterMessage(
  body: string,
  ctx: RulesContext,
  cfg: CharacterConfig = CHARACTER_CONFIG,
): RulesResult {
  const text = body.trim();
  if (text.length === 0) return { ok: false, reason: "empty" };
  if (text.length > cfg.maxBodyChars) return { ok: false, reason: "too_long" };
  if (text.includes("\u2014")) return { ok: false, reason: "em_dash" };
  // handles first: a bare "name.bsky.social" is a handle, not just a link
  if (HANDLE.some((r) => r.test(text))) return { ok: false, reason: "handle" };
  if (LINK.some((r) => r.test(text))) return { ok: false, reason: "link" };
  if ((ctx.sourceTexts ?? []).some((s) => sharesRun(text, s))) {
    return { ok: false, reason: "quoted_post" };
  }
  if (numbersIn(text).some((n) => !ctx.allowedNumbers.has(n))) {
    return { ok: false, reason: "invented_number" };
  }
  if (BETTING.test(text)) return { ok: false, reason: "betting" };
  if (INJURY.test(text)) return { ok: false, reason: "injury" };
  if (ABUSE.test(text)) return { ok: false, reason: "abuse" };
  if (STREAMS.test(text)) return { ok: false, reason: "streams_or_shows_match" };
  if (OFFICIAL.test(text)) return { ok: false, reason: "official_ties" };
  if (GAME.test(text)) return { ok: false, reason: "says_game" };
  if (ATTEND.test(text)) return { ok: false, reason: "attend" };
  if (REAL_LIFE.some((r) => r.test(text))) return { ok: false, reason: "real_life" };
  if (BOT_TALK.test(text)) return { ok: false, reason: "bot_talk" };
  return { ok: true };
}

/** Every number in a stats payload / mood snapshot, for RulesContext. Walks
 *  any JSON value and collects numbers and digit runs inside strings. */
export function collectAllowedNumbers(...sources: unknown[]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (v == null) return;
    if (typeof v === "number" && Number.isFinite(v)) {
      for (const n of numbersIn(String(v))) out.add(n);
    } else if (typeof v === "string") {
      for (const n of numbersIn(v)) out.add(n);
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (typeof v === "object") {
      Object.values(v as Record<string, unknown>).forEach(walk);
    }
  };
  sources.forEach(walk);
  return out;
}
