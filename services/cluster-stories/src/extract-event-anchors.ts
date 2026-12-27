/** Which proper actors, unit-classed figures, and calendar dates anchor an article's event? */
import type { Article } from "./declare-cluster-contracts";
import { DECIMAL, publishedCasefold, publishedScalars, SPACE } from "./story-unicode";

export type EventAnchors = {
  namedAnchors: ReadonlySet<string>;
  broadAnchors: ReadonlySet<string>;
  titlePolities: ReadonlySet<string>;
  titleHasForum: boolean;
  quantitiesByUnit: ReadonlyMap<string, readonly number[]>;
  explicitDates: ReadonlySet<string>;
};

const SUMMARY_ANCHOR_MAX_SCALARS = 450;
const RELATIVE_DEDUP_TOLERANCE = 0.005;
const decimalChar = new RegExp(DECIMAL, "u");
const upperStart = /^\p{Lu}/u;
const lowerStart = /^\p{Ll}/u;
const interiorUpper = /^[\p{L}\p{N}]*(?:\p{Ll}[\p{L}\p{N}]*\p{Lu}|\p{Lu}\p{Lu}+[\p{Ll}])[\p{L}\p{N}]*$/u;
const allCapsAcronym = /^[A-Z][A-Z0-9]{1,7}$/;
const hasTwoAsciiCaps = /(?:.*[A-Z]){2}/;
const nonWordEdge = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const whitespaceRun = new RegExp(`[${SPACE}]+`, "gu");

const MONTHS: Readonly<Record<string, string>> = {
  january: "01", jan: "01", february: "02", feb: "02", march: "03", mar: "03",
  april: "04", apr: "04", may: "05", june: "06", jun: "06", july: "07", jul: "07",
  august: "08", aug: "08", september: "09", sep: "09", sept: "09",
  october: "10", oct: "10", november: "11", nov: "11", december: "12", dec: "12",
};
const WEEKDAYS = new Set([
  "monday", "mon", "tuesday", "tue", "tues", "wednesday", "wed",
  "thursday", "thu", "thur", "thurs", "friday", "fri", "saturday", "sat", "sunday", "sun",
]);

const SCALES: Readonly<Record<string, number>> = {
  k: 1e3, thousand: 1e3, lakh: 1e5, m: 1e6, mn: 1e6, million: 1e6,
  crore: 1e7, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, tn: 1e12, trillion: 1e12,
};

const PREFIX_CURRENCIES: readonly (readonly [string, string])[] = [
  ["us$", "currency:USD"], ["s$", "currency:SGD"], ["au$", "currency:AUD"], ["a$", "currency:AUD"],
  ["ca$", "currency:CAD"], ["c$", "currency:CAD"], ["nz$", "currency:NZD"], ["hk$", "currency:HKD"],
  ["nt$", "currency:TWD"], ["$", "currency:USD"], ["\u20ac", "currency:EUR"], ["\u00a3", "currency:GBP"],
  ["\u00a5", "currency:JPY"], ["\u20b9", "currency:INR"], ["\u20a9", "currency:KRW"],
  ["usd", "currency:USD"], ["eur", "currency:EUR"], ["gbp", "currency:GBP"], ["jpy", "currency:JPY"],
  ["cny", "currency:CNY"], ["rmb", "currency:CNY"], ["inr", "currency:INR"], ["rs.", "currency:INR"],
  ["rs", "currency:INR"], ["sgd", "currency:SGD"], ["aud", "currency:AUD"], ["krw", "currency:KRW"],
  ["chf", "currency:CHF"], ["cad", "currency:CAD"],
];

const SUFFIX_UNITS: Readonly<Record<string, { unitClass: string; factor: number }>> = {
  usd: { unitClass: "currency:USD", factor: 1 }, dollar: { unitClass: "currency:USD", factor: 1 },
  dollars: { unitClass: "currency:USD", factor: 1 }, eur: { unitClass: "currency:EUR", factor: 1 },
  euro: { unitClass: "currency:EUR", factor: 1 }, euros: { unitClass: "currency:EUR", factor: 1 },
  gbp: { unitClass: "currency:GBP", factor: 1 }, pound: { unitClass: "currency:GBP", factor: 1 },
  pounds: { unitClass: "currency:GBP", factor: 1 }, jpy: { unitClass: "currency:JPY", factor: 1 },
  yen: { unitClass: "currency:JPY", factor: 1 }, cny: { unitClass: "currency:CNY", factor: 1 },
  rmb: { unitClass: "currency:CNY", factor: 1 }, yuan: { unitClass: "currency:CNY", factor: 1 },
  inr: { unitClass: "currency:INR", factor: 1 }, rupee: { unitClass: "currency:INR", factor: 1 },
  rupees: { unitClass: "currency:INR", factor: 1 }, sgd: { unitClass: "currency:SGD", factor: 1 },
  aud: { unitClass: "currency:AUD", factor: 1 }, krw: { unitClass: "currency:KRW", factor: 1 },
  won: { unitClass: "currency:KRW", factor: 1 }, chf: { unitClass: "currency:CHF", factor: 1 },
  kw: { unitClass: "power_watt", factor: 1e-3 }, kilowatt: { unitClass: "power_watt", factor: 1e-3 },
  kilowatts: { unitClass: "power_watt", factor: 1e-3 }, mw: { unitClass: "power_watt", factor: 1 },
  megawatt: { unitClass: "power_watt", factor: 1 }, megawatts: { unitClass: "power_watt", factor: 1 },
  gw: { unitClass: "power_watt", factor: 1e3 }, gigawatt: { unitClass: "power_watt", factor: 1e3 },
  gigawatts: { unitClass: "power_watt", factor: 1e3 }, kwh: { unitClass: "energy_wh", factor: 1e-3 },
  mwh: { unitClass: "energy_wh", factor: 1 }, gwh: { unitClass: "energy_wh", factor: 1e3 },
  "%": { unitClass: "percentage", factor: 1 }, percent: { unitClass: "percentage", factor: 1 },
  pct: { unitClass: "percentage", factor: 1 }, "percentage point": { unitClass: "percentage", factor: 1 },
  "percentage points": { unitClass: "percentage", factor: 1 }, bps: { unitClass: "percentage", factor: 0.01 },
  bp: { unitClass: "percentage", factor: 0.01 }, "basis point": { unitClass: "percentage", factor: 0.01 },
  "basis points": { unitClass: "percentage", factor: 0.01 },
};

const EXCLUDED_ACRONYMS = new Set([
  "MW", "GW", "KW", "MWH", "KWH", "GWH", "USD", "EUR", "GBP", "JPY", "CNY", "RMB",
  "INR", "SGD", "AUD", "KRW", "CHF", "CAD", "NZD", "HKD", "TWD", "CEO", "CFO", "COO",
  "CTO", "CIO", "AI", "ML", "IT", "TV", "PC", "PR", "HR", "Q1", "Q2", "Q3", "Q4",
  "H1", "H2", "FY", "GDP", "CPI", "PPI", "BPS", "YOY", "QOQ", "MOM", "IPO", "ETF",
  "ESG", "B2B", "API", "SDK", "GPU", "CPU", "LLM", "II", "III", "IV", "VI", "VII",
  "VIII", "IX", "AM", "PM", "UTC", "GMT", "EST", "PST", "RS",
]);
const EXCLUDED_ACRONYMS_LOWER = new Set([...EXCLUDED_ACRONYMS].map(code => code.toLowerCase()));

const BOUND_PLACE_PREFIXES = new Set([
  "new", "north", "south", "east", "west", "central", "santa", "san", "st", "saint",
  "mount", "mt", "uttar", "madhya", "himachal", "andhra", "arunachal", "hong", "sri",
  "saudi", "costa", "puerto", "abu", "tel", "kuala", "buenos", "rio", "sao", "las", "los",
]);

const SPAN_CONNECTORS = new Set(["of", "for", "the", "and", "&"]);
const COMPOUND_PROPER_SUFFIXES = ["-based", "-led", "-backed", "-owned", "-headquartered", "-run"];

const DEMONYMS: Readonly<Record<string, string>> = {
  finnish: "finland", japanese: "japan", australian: "australia", korean: "korea",
  european: "europe", indian: "india", singaporean: "singapore", american: "us",
  america: "us", usa: "us", british: "uk", britain: "uk", chinese: "china",
  german: "germany", french: "france", russian: "russia", canadian: "canada",
  italian: "italy", spanish: "spain", dutch: "netherlands", swedish: "sweden",
  norwegian: "norway", danish: "denmark", swiss: "switzerland", taiwanese: "taiwan",
  indonesian: "indonesia", ukrainian: "ukraine", mexican: "mexico", brazilian: "brazil",
  israeli: "israel", iranian: "iran", turkish: "turkey", pakistani: "pakistan",
};

const SOVEREIGN_POLITIES = new Set([
  ...Object.values(DEMONYMS),
  "us", "uk", "eu", "un", "china", "india", "canada", "france", "germany", "japan",
  "russia", "ukraine", "australia", "south_africa", "mexico", "brazil", "italy",
  "spain", "netherlands", "sweden", "norway", "denmark", "switzerland", "finland",
  "taiwan", "indonesia", "singapore", "south_korea", "north_korea", "korea",
  "israel", "iran", "saudi_arabia", "turkey", "pakistan", "bangladesh", "vietnam",
]);

const MULTILATERAL_FORUMS = new Set([
  "g20", "g7", "g8", "brics", "nato", "asean", "apec", "unga", "wef", "davos",
  "cop28", "cop29", "cop30", "cop31", "summit", "plenary",
]);

export const BROAD_BACKDROP_ANCHORS = new Set([
  ...MULTILATERAL_FORUMS,
  "us", "uk", "eu", "un", "europe", "china", "india", "russia", "ukraine",
  "canada", "australia", "france", "germany", "japan",
]);

const PROTECTED_PLACE_ANCHORS = new Set([...SOVEREIGN_POLITIES, "xi"]);

const PERSON_ROLE_WORDS = new Set([
  "president", "minister", "prime", "secretary", "governor", "chancellor",
  "senator", "chief", "king", "prince", "queen", "leader", "spokesperson", "pm",
]);

const PHRASE_ALIASES: readonly (readonly [string, readonly string[]])[] = [
  ["federal reserve", ["fed", "us"]],
  ["federal open market committee", ["fed", "fomc", "us"]],
  ["us fed", ["fed", "us"]],
  ["u.s. fed", ["fed", "us"]],
  ["bank of japan", ["boj", "japan"]],
  ["reserve bank of australia", ["rba", "australia"]],
  ["european central bank", ["ecb", "europe"]],
  ["bank of england", ["boe", "uk"]],
  ["european space agency", ["esa", "europe"]],
  ["new south wales", ["new_south_wales", "nsw"]],
  ["south korea", ["south_korea", "korea"]],
  ["north korea", ["north_korea", "korea"]],
  ["south africa", ["south_africa"]],
  ["saudi arabia", ["saudi_arabia"]],
  ["great britain", ["uk"]],
  ["new york", ["new_york"]],
  ["santa clara", ["santa_clara"]],
  ["uttar pradesh", ["uttar_pradesh"]],
  ["madhya pradesh", ["madhya_pradesh"]],
  ["west bengal", ["west_bengal", "bengal"]],
  ["tamil nadu", ["tamil_nadu"]],
  ["mar-a-lago", ["mar_a_lago"]],
  ["super micro", ["super_micro"]],
  ["xi jinping", ["xi", "jinping"]],
  ["renewable portfolio standard", ["rps"]],
  ["united states", ["us"]],
  ["u.s.", ["us"]],
  ["united kingdom", ["uk"]],
  ["u.k.", ["uk"]],
  ["european union", ["eu"]],
  ["united nations", ["un"]],
  ["group of 20", ["g20"]],
  ["group of seven", ["g7"]],
];

/** Does a written name stand only for a backdrop unrelated stories share, such as a large country or a forum? */
export function isBroadBackdropName(name: string): boolean {
  const key = publishedCasefold(name).trim().replace(/\s+/g, " ").replace(/^the /, "");
  const aliases = PHRASE_ALIASES.find(([phrase]) => phrase === key)?.[1];
  const forms = [key.replaceAll(" ", "_"), key.replaceAll(".", ""), DEMONYMS[key], aliases?.length === 1 ? aliases[0] : undefined];
  return forms.some(form => form !== undefined && BROAD_BACKDROP_ANCHORS.has(form));
}

// Generic news-role, institutional, beat, and headline words that never identify a specific event.
const GENERIC_STOPWORDS = new Set([
  ...Object.keys(MONTHS),
  ...WEEKDAYS,
  ...BOUND_PLACE_PREFIXES,
  ...SPAN_CONNECTORS,
  "a", "an", "as", "at", "after", "ahead", "amid", "against", "all", "also", "annual", "around",
  "agency", "agreement", "approval", "approved", "approves", "audit", "auditors", "auction", "authority",
  "awarded", "awards", "backs", "band", "bank", "banking", "base", "basis", "battery", "benchmark",
  "billion", "board", "borrow", "borrowing", "brief", "briefs", "build", "business", "buy",
  "cabinet", "cap", "capacity", "capital", "cargo", "cash", "central", "centre", "center",
  "chairman", "chair", "chief", "chip", "chipmaker", "chips", "city", "claim", "clients", "climbs",
  "closed", "closes", "cloud", "commercial", "commercialize", "commission", "committee", "common",
  "company", "companies", "compliance", "compute", "computing", "concern", "concerns", "consortium",
  "construct", "container", "contract", "contracted", "contracts", "control", "controls", "core",
  "corp", "corporate", "corporation", "cost", "costs", "council", "country", "court", "craft",
  "credit", "crore", "cryptography", "cut", "cuts", "cutting",
  "daily", "data", "day", "days", "deal", "deals", "debt", "decision", "decisions", "decline",
  "defense", "delays", "deliver", "deliveries", "delivery", "department", "deploy", "descent",
  "desk", "detectors", "develop", "development", "director", "directors", "dismissed", "dispute",
  "distributor", "district", "division", "dockworkers", "dollar", "dollars",
  "early", "earnings", "economic", "economy", "edition", "element", "employment", "end", "ends",
  "energy", "enterprise", "enter", "enters", "equipment", "equity", "error", "errors", "estate",
  "euro", "euros", "exchange", "executive", "executives", "expansion", "expectations", "export",
  "extends", "extension",
  "facility", "federal", "federation", "feed", "file", "files", "filing", "filings", "final",
  "finance", "financial", "financing", "firm", "firms", "first", "fixed", "flagged", "following",
  "foreign", "former", "found", "freighter", "fund", "funding", "funds", "further", "future",
  "gain", "gains", "general", "global", "goods", "governance", "government", "governor", "grid",
  "grids", "group", "growth",
  "half", "halting", "hardware", "head", "health", "high", "higher", "hike", "hikes", "hold",
  "holds", "home", "host", "hours", "house", "household",
  "inc", "increase", "increases", "index", "industrial", "industry", "inflation", "infrastructure",
  "initial", "insider", "installation", "institute", "institution", "interest", "interstate",
  "internal", "international", "into", "investment", "investor", "investors", "issue", "issued", "issues",
  "joint", "judge", "justice", "justices",
  "key", "lakh", "lander", "lapses", "large", "largest", "late", "latest", "launch", "launched",
  "launches", "law", "lawsuit", "lead", "leader", "leaders", "leading", "leads", "left", "legal",
  "level", "lift", "lifted", "lifts", "line", "link", "linked", "litigation", "loan", "loans",
  "local", "logistics", "long", "lose", "loses", "loss", "low", "lower", "ltd", "lunar",
  "magazine", "main", "major", "maker", "management", "manager", "manufacturing", "market", "markets",
  "media", "meeting", "member", "members", "metropolitan", "million", "minister", "ministry",
  "model", "models", "module", "monetary", "month", "months", "moon", "more", "mortgage", "move",
  "moves", "multi",
  "national", "near", "negligence", "network", "neutral", "news", "next", "node", "nodes",
  "nuclear", "number",
  "office", "official", "officials", "officer", "officers", "open", "opened", "opens", "operating", "operation",
  "operations", "operator", "operators", "optical", "order", "orders", "outlook", "over",
  "package", "pact", "park", "part", "partner", "partners", "partnership", "pay", "percent",
  "percentage", "period", "petitioned", "phase", "photonic", "photonics", "plan", "plans", "plant",
  "platform", "plc", "point", "points", "police", "policymakers", "policy", "port", "portfolio",
  "post", "power", "pre", "president", "press", "price", "prices", "prime", "prior", "private",
  "probe", "procure", "produce", "production", "program", "project", "projected", "projects",
  "public", "push",
  "quantum", "quarter", "quarterly",
  "raise", "raised", "raises", "rate", "rates", "ratify", "reaction", "reactions", "record",
  "records", "reduced", "reduces", "reform", "regional", "regulator", "regulators", "regulatory",
  "release", "renewable", "report", "reported", "reports", "republic", "research", "reserve",
  "rescued", "rescue", "rehabilitation", "resilience", "resumed", "retail", "review", "revised", "rise", "rises", "rising", "risk",
  "robotic", "round", "rule", "rules", "ruling",
  "safety", "salary", "sale", "sales", "scale", "schedule", "science", "scientific", "score",
  "search", "second", "sector", "secures", "security", "seed", "seek", "seeks", "selected",
  "selects", "semiconductor", "semiconductors", "senior", "series", "service", "services",
  "session", "set", "sets", "settlement", "share", "shares", "short", "sign", "signal", "signals",
  "signed", "signs", "silicon", "single", "site", "slashed", "slashes", "small", "software",
  "solar", "source", "space", "special", "standard", "start", "starts", "startup", "startups",
  "state", "states", "station", "steady", "stock", "stocks", "storage", "story", "strategic",
  "stress", "strike", "study", "suit", "summary", "superconducting", "supply", "supreme",
  "surface", "system", "systems",
  "take", "takes", "talk", "talks", "target", "tariff", "tariffs", "tax", "team", "tech",
  "technology", "tender", "tenders", "term", "terminal", "test", "testbed", "testing", "their",
  "third", "thousand", "three", "time", "times", "today", "top", "total", "trade", "trading",
  "transition", "transport", "treasury", "trial", "trillion", "two",
  "ultra", "unanimously", "uncertainty", "under", "underwriting", "union", "unit", "united",
  "university", "update", "utility",
  "value", "venture", "vessels", "vice", "vote", "voted", "votes",
  "wafers", "wage", "warning", "warns", "week", "weeks", "weigh", "weighs", "wholesale", "win",
  "wind", "wins", "wire", "with", "work", "workers", "world",
  "year", "years", "yield",
]);

function normalizeAsciiDigits(text: string): string {
  return [...text].map(char => {
    if (char <= "9" || !decimalChar.test(char)) return char;
    const code = char.codePointAt(0)!;
    let zero = code;
    while (decimalChar.test(String.fromCodePoint(zero - 1))) zero--;
    return String((code - zero) % 10);
  }).join("");
}

function selectOpeningSummary(summary: string): string {
  const clean = publishedScalars(summary)
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(whitespaceRun, " ")
    .trim();
  const capped = [...clean].slice(0, SUMMARY_ANCHOR_MAX_SCALARS).join("");
  const sentences = splitSentences(capped);
  return sentences.slice(0, 2).join(" ");
}

const ABBREVIATIONS = /(?:^|\s)(?:rs|mr|ms|mrs|dr|prof|st|no|vs|inc|ltd|corp|co|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|u\.s|u\.k|e\.u)$/i;

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    if (ch === "." && i > 0 && i + 1 < text.length && /\d/.test(text[i - 1]!) && /\d/.test(text[i + 1]!)) {
      continue;
    }
    const prefix = text.slice(start, i);
    if (ch === "." && ABBREVIATIONS.test(prefix)) continue;
    let next = i + 1;
    while (next < text.length && /["')\]]/.test(text[next]!)) next++;
    if (next < text.length && /\s/.test(text[next]!)) {
      let afterSpace = next;
      while (afterSpace < text.length && /\s/.test(text[afterSpace]!)) afterSpace++;
      if (afterSpace < text.length && /[\p{Lu}\d"'(]/u.test(text[afterSpace]!)) {
        const piece = text.slice(start, next).trim();
        if (piece) sentences.push(piece);
        start = afterSpace;
        i = afterSpace - 1;
      }
    }
  }
  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function addQuantity(map: Map<string, number[]>, unitClass: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) return;
  const list = map.get(unitClass);
  if (!list) {
    map.set(unitClass, [value]);
    return;
  }
  const exists = list.some(held =>
    Math.abs(held - value) <= RELATIVE_DEDUP_TOLERANCE * Math.max(held, value) + 1e-12);
  if (!exists) list.push(value);
}

function isPrecededByPer(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 12), index);
  return /(?:^|[\s(])per\s+$|\/\s*$/i.test(before);
}

function extractQuantities(foldedText: string): Map<string, number[]> {
  const quantities = new Map<string, number[]>();
  const text = normalizeAsciiDigits(foldedText);

  // Word-fraction interest-rate phrases ("quarter-point", "half-point", "half a percentage point").
  if (/\bthree[-\s]quarter[-\s]point\b/.test(text)) addQuantity(quantities, "percentage", 0.75);
  if (/\bquarter[-\s]point\b/.test(text)) addQuantity(quantities, "percentage", 0.25);
  if (/\bhalf[-\s](?:a\s+percentage\s+)?point\b/.test(text)) addQuantity(quantities, "percentage", 0.5);

  // Prefix currency quantities (e.g. "$1", "EUR 420 million", "Rs 2.86", "SGD 480,000").
  const prefixPattern = /(?:^|(?<=[\s([{-]))(us\$|s\$|au\$|a\$|ca\$|c\$|nz\$|hk\$|nt\$|\$|\u20ac|\u00a3|\u00a5|\u20b9|\u20a9|(?:usd|eur|gbp|jpy|cny|rmb|inr|rs\.?|sgd|aud|krw|chf|cad)(?=[\s\d]))\s*(\d[\d,]*(?:\.\d+)?)(?:[-\s]*(thousand|million|billion|trillion|crore|lakh|mn|bn|tn|k|m|b|t)\b)?/dg;
  for (const match of text.matchAll(prefixPattern)) {
    const start = match.indices![0]![0];
    if (isPrecededByPer(text, start)) continue;
    const rawPrefix = match[1]!;
    const entry = PREFIX_CURRENCIES.find(([token]) => token === rawPrefix);
    if (!entry) continue;
    const base = Number(match[2]!.replaceAll(",", ""));
    const mult = match[3] ? (SCALES[match[3]] ?? 1) : 1;
    addQuantity(quantities, entry[1], base * mult);
  }

  // Suffix currency, power, energy, and percentage quantities (e.g. "420M-Euro", "600 MW", "25 bps", "14%").
  const suffixPattern = /(?<![a-z0-9$.])(\d[\d,]*(?:\.\d+)?)(?:[-\s]*(thousand|million|billion|trillion|crore|lakh|mn|bn|tn|k|m|b|t)(?=[\s-]|$))?[-\s]*(%|percentage points?|basis points?|percent|pct|bps|bp|megawatts?|gigawatts?|kilowatts?|mwh|kwh|gwh|mw|gw|kw|dollars?|euros?|pounds?|rupees?|yuan|yen|won|usd|eur|gbp|jpy|cny|rmb|inr|sgd|aud|krw|chf)(?=$|[^a-z])/dg;
  for (const match of text.matchAll(suffixPattern)) {
    const start = match.indices![0]![0];
    if (isPrecededByPer(text, start)) continue;
    const spec = SUFFIX_UNITS[match[3]!];
    if (!spec) continue;
    const base = Number(match[1]!.replaceAll(",", ""));
    const scale = match[2] ? (SCALES[match[2]] ?? 1) : 1;
    addQuantity(quantities, spec.unitClass, base * scale * spec.factor);
  }

  return quantities;
}

function extractExplicitDates(foldedText: string): Set<string> {
  const dates = new Set<string>();
  const text = normalizeAsciiDigits(foldedText);

  const isoPattern = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
  for (const match of text.matchAll(isoPattern)) {
    dates.add(`${match[1]}-${match[2]}-${match[3]}`);
  }

  const monthNames = Object.keys(MONTHS).join("|");
  const monthDayPattern = new RegExp(
    `\\b(${monthNames})\\.?\\s+([1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b(?!\\s*(?:%|percent|pct|m\\b|bn\\b|million|billion))`,
    "g",
  );
  for (const match of text.matchAll(monthDayPattern)) {
    const month = MONTHS[match[1]!]!;
    const day = match[2]!.padStart(2, "0");
    const year = match[3] ?? "--";
    dates.add(`${year}-${month}-${day}`);
  }

  const dayMonthPattern = new RegExp(
    `\\b([1-9]|[12]\\d|3[01])(?:st|nd|rd|th)?\\s+(${monthNames})\\.?(?:\\s+(20\\d{2}))?\\b`,
    "g",
  );
  for (const match of text.matchAll(dayMonthPattern)) {
    const day = match[1]!.padStart(2, "0");
    const month = MONTHS[match[2]!]!;
    const year = match[3] ?? "--";
    dates.add(`${year}-${month}-${day}`);
  }

  return dates;
}

type SurfaceToken = {
  raw: string;
  clean: string;
  folded: string;
  capitalized: boolean;
  possessive: boolean;
  compoundProper: boolean;
};

function tokenizeSentence(sentence: string): SurfaceToken[] {
  const parts = sentence.split(whitespaceRun).filter(Boolean);
  const tokens: SurfaceToken[] = [];
  for (const part of parts) {
    let trimmed = part.replace(nonWordEdge, "");
    if (!trimmed) continue;
    let possessive = false;
    if (/(?:'s|\u2019s)$/i.test(trimmed)) {
      trimmed = trimmed.slice(0, -2);
      possessive = true;
    }
    let compoundProper = false;
    const lowerCheck = publishedCasefold(trimmed);
    for (const suffix of COMPOUND_PROPER_SUFFIXES) {
      if (lowerCheck.endsWith(suffix) && trimmed.length > suffix.length + 1) {
        trimmed = trimmed.slice(0, trimmed.length - suffix.length);
        compoundProper = true;
        break;
      }
    }
    trimmed = trimmed.replace(nonWordEdge, "");
    if (!trimmed) continue;
    const folded = publishedCasefold(trimmed);
    tokens.push({
      raw: part,
      clean: trimmed,
      folded,
      capitalized: upperStart.test(trimmed),
      possessive,
      compoundProper,
    });
  }
  return tokens;
}

function buildMastheadExclusions(sourceId: string, sourceName: string): Set<string> {
  const excluded = new Set<string>();
  const combined = `${sourceId.replaceAll("-", " ")} ${sourceName}`;
  for (const raw of combined.split(whitespaceRun)) {
    const folded = publishedCasefold(raw.replace(nonWordEdge, ""));
    if (folded.length < 2) continue;
    const canonical = DEMONYMS[folded] ?? folded;
    if (PROTECTED_PLACE_ANCHORS.has(canonical)) continue;
    excluded.add(folded);
  }
  return excluded;
}

function emitCanonicalAnchor(
  target: Set<string>,
  broadTarget: Set<string>,
  rawFolded: string,
  mastheadExcluded: ReadonlySet<string>,
): void {
  const normalized = DEMONYMS[rawFolded] ?? rawFolded;
  if (normalized.length < 2) return;
  if (/^\d+$/.test(normalized)) return;
  if (MULTILATERAL_FORUMS.has(normalized)) {
    broadTarget.add(normalized);
    return;
  }
  if (/^[a-z]{1,4}-\d{1,5}[a-z]?$/.test(normalized)) {
    const compactCode = normalized.replaceAll("-", "");
    if (!EXCLUDED_ACRONYMS_LOWER.has(compactCode) && !mastheadExcluded.has(compactCode)) {
      target.add(compactCode);
    }
    return;
  }
  if (EXCLUDED_ACRONYMS_LOWER.has(normalized)) return;
  if (!normalized.includes("_") && normalized.length < 3 && !PROTECTED_PLACE_ANCHORS.has(normalized)) return;
  if (GENERIC_STOPWORDS.has(normalized)) return;
  if (mastheadExcluded.has(normalized) && !PROTECTED_PLACE_ANCHORS.has(normalized)) return;
  if (BROAD_BACKDROP_ANCHORS.has(normalized)) broadTarget.add(normalized);
  target.add(normalized);
}

function emitSpanTokens(
  span: readonly SurfaceToken[],
  target: Set<string>,
  broadTarget: Set<string>,
  mastheadExcluded: ReadonlySet<string>,
): void {
  const contentWords = span.filter(
    tok => tok.capitalized && !SPAN_CONNECTORS.has(tok.folded) && !EXCLUDED_ACRONYMS_LOWER.has(tok.folded),
  );
  if (contentWords.length >= 3 && !contentWords.some(tok => PERSON_ROLE_WORDS.has(tok.folded))) {
    const initialism = contentWords.map(tok => [...tok.clean][0]!).join("").toUpperCase();
    if (allCapsAcronym.test(initialism) && !EXCLUDED_ACRONYMS.has(initialism)) {
      const foldedInit = initialism.toLowerCase();
      if (!mastheadExcluded.has(foldedInit) && !MULTILATERAL_FORUMS.has(foldedInit)) {
        target.add(foldedInit);
      }
    }
  }

  for (let i = 0; i < contentWords.length; i++) {
    const first = contentWords[i]!;
    if (BOUND_PLACE_PREFIXES.has(first.folded) && i + 1 < contentWords.length) {
      const boundParts = [first.folded];
      while (i + 1 < contentWords.length && BOUND_PLACE_PREFIXES.has(contentWords[i]!.folded)) {
        i++;
        boundParts.push(contentWords[i]!.folded);
      }
      const bound = boundParts.join("_");
      target.add(bound);
      const tail = boundParts[boundParts.length - 1]!;
      if (!BOUND_PLACE_PREFIXES.has(tail) && tail.length >= 4 && !GENERIC_STOPWORDS.has(tail)) {
        emitCanonicalAnchor(target, broadTarget, tail, mastheadExcluded);
      }
      continue;
    }
    emitCanonicalAnchor(target, broadTarget, first.folded, mastheadExcluded);
  }
}

function extractCasingUnambiguous(
  tokens: readonly SurfaceToken[],
  target: Set<string>,
  broadTarget: Set<string>,
  mastheadExcluded: ReadonlySet<string>,
): void {
  for (const token of tokens) {
    const cleanHyphen = token.clean.replace(/[\u2013\u2014]/g, "-");
    if (/^[A-Za-z]{1,4}-\d{1,5}[A-Za-z]?$/.test(cleanHyphen)) {
      const compactCode = publishedCasefold(cleanHyphen.replaceAll("-", ""));
      if (!EXCLUDED_ACRONYMS_LOWER.has(compactCode) && !mastheadExcluded.has(compactCode)) {
        target.add(compactCode);
      }
      continue;
    }
    for (const piece of cleanHyphen.split("-")) {
      if (!piece) continue;
      if (allCapsAcronym.test(piece) && hasTwoAsciiCaps.test(piece) && !EXCLUDED_ACRONYMS.has(piece)) {
        const folded = piece.toLowerCase();
        if (MULTILATERAL_FORUMS.has(folded)) {
          broadTarget.add(folded);
          continue;
        }
        if (!mastheadExcluded.has(folded)) {
          if (BROAD_BACKDROP_ANCHORS.has(folded)) broadTarget.add(folded);
          target.add(folded);
        }
        continue;
      }
      if (interiorUpper.test(piece)) {
        const folded = publishedCasefold(piece);
        if (MULTILATERAL_FORUMS.has(folded)) {
          broadTarget.add(folded);
        } else if (!mastheadExcluded.has(folded) && !GENERIC_STOPWORDS.has(folded)) {
          target.add(folded);
        }
      }
    }
  }
}

function extractSpanAnchorsFromSentence(
  tokens: readonly SurfaceToken[],
  isSentenceCased: boolean,
  titleFoldedWords: ReadonlySet<string>,
  target: Set<string>,
  broadTarget: Set<string>,
  mastheadExcluded: ReadonlySet<string>,
): void {
  let idx = 0;
  while (idx < tokens.length) {
    const startToken = tokens[idx]!;
    if (!startToken.capitalized) {
      idx++;
      continue;
    }
    const span: SurfaceToken[] = [startToken];
    let cursor = idx + 1;
    while (cursor < tokens.length) {
      const next = tokens[cursor]!;
      if (next.capitalized) {
        span.push(next);
        cursor++;
        continue;
      }
      if (SPAN_CONNECTORS.has(next.folded) && cursor + 1 < tokens.length && tokens[cursor + 1]!.capitalized) {
        span.push(next, tokens[cursor + 1]!);
        cursor += 2;
        continue;
      }
      break;
    }

    const capCount = span.filter(tok => tok.capitalized).length;
    if (capCount >= 2) {
      if (isSentenceCased || span.some(tok => SPAN_CONNECTORS.has(tok.folded) || BOUND_PLACE_PREFIXES.has(tok.folded))) {
        emitSpanTokens(span, target, broadTarget, mastheadExcluded);
      }
    } else if (isSentenceCased) {
      const single = span[0]!;
      if (idx > 0 || single.compoundProper || single.possessive
        || titleFoldedWords.has(single.folded) || DEMONYMS[single.folded] !== undefined) {
        emitCanonicalAnchor(target, broadTarget, single.folded, mastheadExcluded);
      }
    }
    idx = cursor;
  }
}

function extractHeadlineForumAndPolities(cleanTitle: string): {
  titlePolities: Set<string>;
  titleHasForum: boolean;
} {
  const titleFolded = publishedCasefold(cleanTitle).replace(/[\u2013\u2014]/g, "-");
  const titlePolities = new Set<string>();
  let titleHasForum = false;

  for (const [phrase, aliases] of PHRASE_ALIASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "u").test(titleFolded)) {
      for (const alias of aliases) {
        if (MULTILATERAL_FORUMS.has(alias)) titleHasForum = true;
        if (SOVEREIGN_POLITIES.has(alias)) titlePolities.add(alias);
      }
    }
  }

  for (const rawWord of titleFolded.split(/[^\p{L}\p{N}.]+/u)) {
    const stripped = rawWord.replace(/^(?:'s|\u2019s)|(?:'s|\u2019s)$/g, "").replace(/^\.+|\.+$/g, "");
    if (!stripped) continue;
    if (stripped === "u.s") {
      titlePolities.add("us");
      continue;
    }
    if (stripped === "u.k") {
      titlePolities.add("uk");
      continue;
    }
    if (stripped === "e.u") {
      titlePolities.add("eu");
      continue;
    }
    const word = stripped.replaceAll(".", "");
    const canonical = DEMONYMS[word] ?? word;
    if (MULTILATERAL_FORUMS.has(canonical)) titleHasForum = true;
    if (SOVEREIGN_POLITIES.has(canonical)) titlePolities.add(canonical);
  }
  if (titlePolities.has("south_korea") || titlePolities.has("north_korea")) {
    titlePolities.delete("korea");
  }
  return { titlePolities, titleHasForum };
}

export function extractArticleEventAnchors(
  article: Pick<Article, "title" | "summary" | "source_id" | "source_name">,
): EventAnchors {
  const cleanTitle = publishedScalars(article.title).normalize("NFC");
  const openingSummary = selectOpeningSummary(article.summary);
  const combinedFolded = publishedCasefold(`${cleanTitle} . ${openingSummary}`);

  const quantitiesByUnit = extractQuantities(combinedFolded);
  const explicitDates = extractExplicitDates(combinedFolded);
  const namedAnchors = new Set<string>();
  const broadAnchors = new Set<string>();
  const mastheadExcluded = buildMastheadExclusions(article.source_id, article.source_name);
  const { titlePolities, titleHasForum } = extractHeadlineForumAndPolities(cleanTitle);

  for (const [phrase, aliases] of PHRASE_ALIASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "u").test(combinedFolded)) {
      for (const alias of aliases) {
        if (MULTILATERAL_FORUMS.has(alias)) {
          broadAnchors.add(alias);
          continue;
        }
        if (!mastheadExcluded.has(alias) || PROTECTED_PLACE_ANCHORS.has(alias)) {
          if (BROAD_BACKDROP_ANCHORS.has(alias)) broadAnchors.add(alias);
          namedAnchors.add(alias);
        }
      }
    }
  }

  const normalizedTitle = cleanTitle.replace(/[\u2013\u2014]/g, "-");
  const titleTokens = tokenizeSentence(normalizedTitle);
  const nonInitialTitleFoldedWords = new Set(titleTokens.slice(1).map(tok => tok.folded));
  const emptyTitleWords = new Set<string>();
  const titleContentTokens = titleTokens.filter(tok => [...tok.clean].length >= 3);
  const titleLowerCount = titleContentTokens.filter(tok => lowerStart.test(tok.clean)).length;
  const isTitleSentenceCased = titleContentTokens.length >= 3
    && titleLowerCount / titleContentTokens.length >= 0.4;

  extractCasingUnambiguous(titleTokens, namedAnchors, broadAnchors, mastheadExcluded);
  extractSpanAnchorsFromSentence(titleTokens, isTitleSentenceCased, emptyTitleWords, namedAnchors, broadAnchors, mastheadExcluded);

  for (const sentence of splitSentences(openingSummary)) {
    const sentenceTokens = tokenizeSentence(sentence.replace(/[\u2013\u2014]/g, "-"));
    extractCasingUnambiguous(sentenceTokens, namedAnchors, broadAnchors, mastheadExcluded);
    extractSpanAnchorsFromSentence(sentenceTokens, true, nonInitialTitleFoldedWords, namedAnchors, broadAnchors, mastheadExcluded);
  }

  return { namedAnchors, broadAnchors, titlePolities, titleHasForum, quantitiesByUnit, explicitDates };
}

export function extractWindowEventAnchors(
  articles: readonly Pick<Article, "item_id" | "title" | "summary" | "source_id" | "source_name">[],
  distinctUrlCount = articles.length,
): Map<string, EventAnchors> {
  const rawById = new Map<string, EventAnchors>();
  for (const article of articles) {
    rawById.set(article.item_id, extractArticleEventAnchors(article));
  }
  if (distinctUrlCount < 20) return rawById;

  const maxDocFreq = Math.max(15, Math.ceil(0.06 * distinctUrlCount));
  const docFreq = new Map<string, number>();
  for (const anchors of rawById.values()) {
    for (const token of anchors.namedAnchors) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }

  const pruned = new Map<string, EventAnchors>();
  for (const [id, anchors] of rawById) {
    let changed = false;
    const filtered = new Set<string>();
    const promotedBroad = new Set<string>(anchors.broadAnchors);
    for (const token of anchors.namedAnchors) {
      if (!token.includes("_") && (docFreq.get(token) ?? 0) > maxDocFreq) {
        changed = true;
        promotedBroad.add(token);
      } else {
        filtered.add(token);
      }
    }
    pruned.set(id, changed ? { ...anchors, namedAnchors: filtered, broadAnchors: promotedBroad } : anchors);
  }
  return pruned;
}
