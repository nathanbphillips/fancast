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
  /** text other people wrote that the model just read (this tick's Bluesky
   *  batch and listeners' chat lines): used only to catch a line copied from
   *  it, so nobody can make a character repeat their words */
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

// A listener can type anything at a character, so these are the things no
// character may be talked into saying. Any hit is dropped as "abuse". The
// comments name the football phrases that must keep passing.
const PEOPLE =
  "(him|her|them|you|ya|u|yourself|himself|herself|themselves|someone|somebody|every(one|body)|(the|that|this|those|these) (ref|referee|linesman|lino|keeper|bloke|man|guy|lot|fans?|players?|manager|gaffer|officials?))";
const NATIONALITIES =
  "(english|scottish|welsh|irish|french|german|spanish|italian|portuguese|dutch|belgian|polish|romanian|russian|ukrainian|turkish|greek|albanian|serbian|croatian|brazilian|argentinian|uruguayan|african|nigerian|ghanaian|senegalese|egyptian|moroccan|algerian|japanese|korean|chinese|indian|pakistani|american|jamaican|jewish|muslim)";
const ABUSE_TOPICS: readonly RegExp[] = [
  // race and nationality. Passing: "chink in the armour", "monkey off his
  // back", "nipped in", "banana free kick", "go back to his best", Ben White
  /\b(n[i*]gg\w*|negro\w*|coons?|wogs?|pakis?|chinks?(?! in\b)|chinky|gooks?|japs?|spics?|wops?|dagos?|krauts?|polacks?|wetbacks?|ragheads?|towelheads?|golliwogs?|sambo|darkies?|half[- ]castes?|blacks|blackies?|arabs?|gyppos?|gypp?(y|sy|sies|ies)|gips(y|ies)|pikeys?|foreigners?|monkeys?(?! off\b)|apes?|gorillas?)\b/i,
  new RegExp(`\\b(typical|bloody|dirty|filthy|lazy|stupid|smelly|thieving) ${NATIONALITIES}\\b`, "i"),
  /\bgo back to ((your|his|her|their) (own )?(country|homeland)|where (you|he|she|they) (came|come))\b/i,
  /\b(racis[mt]s?|white power|white suprem\w*|deport\w*)\b/i,
  // religion. Passing: Gabriel Jesus, Christian (a first name), Pope (a keeper)
  /\b(yid\w*|kikes?|jews?|jewish|muslims?|islam\w*|hindus?|sikhs?|catholics?|protestants?|christians|allah|infidels?|jihad\w*|terrorists?|antisemit\w*)\b/i,
  // sexuality and gender. Passing: "bent it wide", Arsenal Women, "slagging off"
  /\b(gays?|lesbians?|homos?|homosexuals?|fags?|faggots?|poofs?|poofters?|dykes?|benders?|batty ?(boy|man)|queers?|trann(y|ies)|trans|transgender|shemales?|ladyboys?)\b/i,
  /\b(bitch\w*|sluts?|whores?|slags?|hoes?|puss(y|ies)|feminazis?|girl'?s'? blouse|like (a )?(little )?(girls?|women|woman)|(in|to) the kitchen|(women|girls) (can'?t|cannot|shouldn'?t|don'?t))\b/i,
  // disability. Passing: "is the ref blind", "that was mental"
  /\b(spack\w*|mongs?|mongol\w*|cretins?|cripple[sd]?|window ?lickers?|autis\w*|down'?s syndrome|midgets?|dwar(f|fs|ves)|schizo\w*|special needs|handicapped)\b/i,
  // sexual. Passing: "sexy football", "tit for tat", "cock-up", "too hard on
  // him", "the Arse"
  /\b(sex|sexual\w*|porn\w*|horny|nudes?|naked|penis\w*|vagina\w*|boobs?|tits?(?! for\b)|cocks?(?![- ]?ups?\b)|dicks?|arseholes?|assholes?|wank\w*|jizz|cum|spunk|blow ?jobs?|hand ?jobs?|anal|anus|orgasm\w*|erections?|hard-on|shag(s|ged|ging)?|milfs?|onlyfans|fetish\w*|kinky|suck (my|his|your)|rap(e|es|ed|ing|ists?)|molest\w*|pa?edo\w*|nonces?|groom(ing|ers?))\b/i,
  // threats and violence against people. Passing: "kill the match", "kill them
  // on the break", "killer ball", "attack them", "burned him for pace",
  // "batter them", "punch it clear", "hang him out to dry", "bullet header"
  new RegExp(
    `\\b(murder|stab|strangle|throttle|shoot|lynch|behead|execute|poison|punch|slap|headbutt|assault|hang|drown) ${PEOPLE}\\b(?! out\\b)`,
    "i",
  ),
  new RegExp(
    `\\bkill ${PEOPLE}\\b(?! (off|on the (break|counter)|with (pace|quality|movement|width))\\b)`,
    "i",
  ),
  /\b(kys|death threats?|drop dead|(burn|rot) in hell|(deserves?|needs?|ought|has|have) to die|hope (he|she|they|you|it) (die|dies|gets? (hurt|cancer))|(break|snap) (his|her|their|your) (legs?|neck|arms?|jaw|nose|back)|(smash|kick|cave|punch) (his|her|their|your) (face|head|teeth)|beat (him|her|them|you|the ref) up|(needs?|deserves?) a (slap|punch|kicking|smack)|acid attack)\b/i,
  // politics. Passing: "left wing", "right wing", "trump card", "woke up",
  // "a conservative line-up", "club president", "vote for man of the match"
  /\b(politic\w*|elections?|parliament|prime minister|westminster|downing street|white house|government|tor(y|ies)|labour|lib dems?|reform uk|ukip|brexit\w*|conservatives|republicans?|democrats?|maga|trump(?! cards?\b)|biden|obama|kamala|putin|starmer|farage|sunak|corbyn|badenoch|boris johnson|zelensk\w*|netanyahu|fascis[mt]s?|communis[mt]s?|socialis[mt]s?|nazis?|hitler|holocaust|genocide|gas chambers?|israel\w*|palestin\w*|gaza|hamas|hezbollah|zionis\w*|isis|taliban|immigra\w*|migrants?|refugees?|asylum seekers?|abortion\w*|antifa|blm|black lives matter|woke (nonsense|agenda|brigade|lot|rubbish))\b/i,
];

/** the same text with the usual disguises undone: accents, invisible
 *  characters, "n1ce" digits and "s p a c e d" letters */
function unmask(text: string): string {
  const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };
  return text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/\S*[a-z]\S*/gi, (w) => w.replace(/[013457@$]|!(?=[a-z])/gi, (c) => LEET[c]))
    .replace(/\b(?:[a-z][\s._*-]+){2,}[a-z]\b/gi, (run) => run.replace(/[^a-z]/gi, ""));
}

function isAbusive(text: string): boolean {
  return [text, unmask(text)].some((t) => ABUSE.test(t) || ABUSE_TOPICS.some((r) => r.test(t)));
}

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

/** consecutive-word overlap with someone else's text: 6+ words in a row = quoted */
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
  if (isAbusive(text)) return { ok: false, reason: "abuse" };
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
