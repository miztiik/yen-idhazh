/** Which cases, weights, queue and readings does the report page show, given everything it reads? */
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import { LINE_REPLAY_ARMS, type LineReplayDay } from "../../../cluster-stories/src/declare-line-replay";
import { RULINGS_VERSION, type CanaryReportSettings, type Rulings } from "../declare-canary-report";
import { readingOrderFor, type MatrixReading, type NearLinePairKeys } from "../declare-canary-matrix";
import type { SimilarityCanariesSchema } from "../declare-similarity-canaries";
import { findPublishedSides, type PublishedDay } from "../read-published-sides";
import { selectNearLinePairs } from "../select-canary-matrix-cli";
import type {
  PageArm, PageCase, PagePair, PageReading, PageSide, ReportPage, Verdict,
} from "./declare-report-page";
import { isDecided } from "./grade-reading";
import { listReasonChanges } from "./mark-reason-characters";
import { mergeReportRuns, type MergedCase, type MergedRuns } from "./merge-report-runs";
import { queueRulings } from "./queue-rulings";
import type { ReportRunFolder } from "./read-report-runs";

export type ReportSources = {
  runs: ReportRunFolder[];
  days: LineReplayDay[];
  rulings: Rulings | null;
  settings: CanaryReportSettings;
  planted_case: string;
  current_models_file: string;
  today: number;
  window_hours: number;
  readDay: (date: string) => Promise<PublishedDay | null>;
  canaries: z.infer<typeof SimilarityCanariesSchema>["pairs"];
  prompts: ReportPage["prompts"];
};

type ReplayPair = LineReplayDay["pairs"][number] & { date: string };

/** Each judged pair once: from its earliest day in the near-line range, else from its earliest day. */
function indexReplayPairs(days: readonly LineReplayDay[], minScore: number, maxScore: number) {
  const eligible = new Map<string, ReplayPair>();
  const other = new Map<string, ReplayPair>();
  for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const pair of day.trusted ? day.pairs : []) {
      const held = pair.rescaled_score >= minScore && pair.rescaled_score <= maxScore ? eligible : other;
      if (!held.has(pair.pair_key)) held.set(pair.pair_key, { ...pair, date: day.date });
    }
  }
  for (const key of eligible.keys()) other.delete(key);
  return { eligible, outside: other };
}

/** The weights depend on how many pairs the sample was picked from, so the replay days must give that very pick. */
function checkSample(days: readonly LineReplayDay[], runs: readonly ReportRunFolder[]) {
  const sampled = runs.filter(run => run.input.cases.some(one => one.cohort === "near_line"));
  const nearLine = (sampled[0] ?? runs[0]!).input.settings.near_line;
  const selected = selectNearLinePairs(days, nearLine);
  const picked = new Map(selected.pairs.map(pair => [pair.pair_key, pair]));
  for (const run of sampled) {
    const own = run.input.cases.flatMap(one => one.cohort === "near_line" ? [one.pair!] : []);
    if (!isDeepStrictEqual(run.input.settings.near_line, nearLine) || own.length !== picked.size
      || !own.every(pair => isDeepStrictEqual(picked.get(pair.pair_key), pair))) {
      throw new Error(`${run.folder}: the replay days differ from the ones its near-line pairs were picked from`);
    }
  }
  return { nearLine, selected };
}

const inReadingOrder = (id: string, [left, right]: readonly [PageSide, PageSide]): [PageSide, PageSide] =>
  readingOrderFor(id) === "as_filed" ? [left, right] : [right, left];

/** Known-answer sides carry no title or time; their canary names the published item that has them. */
async function titleKnownSides(one: MergedCase, sources: ReportSources): Promise<[PageSide, PageSide]> {
  const canary = sources.canaries.find(pair => pair.id === one.id);
  const published = async (side: MergedCase["left"], named?: { date: string | null; item_id: string | null }) => {
    if ((side.title !== null && side.published_at !== null) || !named?.date || !named.item_id) return side;
    const item = (await sources.readDay(named.date))?.items.find(found => found.item_id === named.item_id);
    return item ? { ...side, title: item.title, published_at: item.published_at } : side;
  };
  return inReadingOrder(one.id, [await published(one.left, canary?.left), await published(one.right, canary?.right)]);
}

function parseAnswer(text: string): { reason: string | null } {
  try {
    const value: unknown = JSON.parse(text);
    const reason = value && typeof value === "object" && "reason" in value ? value.reason : null;
    const verdict = value && typeof value === "object" && "verdict" in value ? value.verdict : null;
    return { reason: typeof reason === "string" && (verdict === "YES" || verdict === "NO") ? reason : null };
  } catch (error) {
    if (error instanceof SyntaxError) return { reason: null };
    throw error;
  }
}

/** A refused answer keeps the verdict it names: the model writes it first. */
function refusedVerdict(text: string): Verdict | null {
  try {
    const value: unknown = JSON.parse(text);
    const verdict = value && typeof value === "object" && "verdict" in value ? value.verdict : null;
    return verdict === "YES" || verdict === "NO" ? verdict : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function readPageReading(
  reading: MatrixReading, maxChars: number,
): Omit<PageReading, "arm" | "judge" | "case" | "cpu"> {
  const empty = {
    verdict: null, reason: null, raw_reason: null, changes: [], refusal: null, failure: null, finish: null,
    seconds: null, prompt_tokens: null, completion_tokens: null, thought_tokens: null, timings: null,
    thinking: "", answer: "",
  };
  if (reading.state === "not_started") return { ...empty, state: "pending" };
  const measured = {
    ...empty, finish: reading.finish, seconds: reading.wall_ms / 1000, prompt_tokens: reading.prompt_tokens,
    completion_tokens: reading.completion_tokens, thought_tokens: reading.thought_tokens, timings: reading.timings,
    thinking: reading.thinking, answer: reading.answer,
  };
  if (reading.state === "accepted") {
    // A cleaned reason keeps the model's own words in the answer text.
    const raw = reading.reason_cleaned ? parseAnswer(reading.answer).reason : null;
    return {
      ...measured, state: "accepted", verdict: reading.verdict, reason: reading.reason || null, raw_reason: raw,
      changes: reading.reason_cleaned ? listReasonChanges(raw, reading.reason, maxChars) : [],
    };
  }
  if (reading.state === "invalid") {
    const raw = parseAnswer(reading.answer).reason;
    const byCharacters = reading.refusal === "reason_characters";
    return {
      ...measured, state: "refused", verdict: refusedVerdict(reading.answer), reason: raw, refusal: reading.refusal,
      raw_reason: byCharacters ? raw : null, changes: byCharacters ? listReasonChanges(raw, null, maxChars) : [],
    };
  }
  return reading.state === "timeout" ? { ...measured, state: "timeout" }
    : { ...measured, state: "failed", failure: reading.failure };
}

const quantOf = (name: string) => /\bI?Q\d[A-Z0-9_]*\b/u.exec(name)?.[0] ?? null;
export const shortName = (name: string) => name
  .replace(/\b(I?Q\d[A-Z0-9_]*|IT|QAT|UD|Distill(ed)?|GGUF)\b/gu, "").replace(/\s+/gu, " ").trim();

function labelArms(merged: MergedRuns, trial: ReportPage["prompts"]["trial"]): PageArm[] {
  const { arms } = merged;
  const label = (at: number) => {
    if (arms.length === 2) return at === 0 ? "old prompt" : "new prompt";
    if (arms.length > 2) return `prompt ${at + 1}`;
    return trial && (trial.system !== arms[0]!.system || trial.reask !== arms[0]!.reask) ? "old prompt" : "current prompt";
  };
  return arms.map((arm, at) => ({
    id: arm.id, label: label(at), run_ids: arm.run_ids, system: arm.system, reask: arm.reask, judges: arm.judges,
  }));
}

/** Case ids or pair-key prefixes from config, each naming at most one case. */
function markMirrored(cases: PageCase[], mirrors: NonNullable<CanaryReportSettings["prompt_mirrors"]>) {
  return mirrors.map(mirror => {
    const found = cases.filter(one => one.id === mirror.case || one.id.startsWith(mirror.case));
    if (found.length > 1) throw new Error(`The mirrored case ${mirror.case} names more than one case`);
    if (found[0]) found[0].in_prompt = mirror.prompt_text;
    return { id: found[0]?.id ?? mirror.case, prompt_text: mirror.prompt_text };
  });
}

export async function buildReportPage(sources: ReportSources, renderedAt: Date): Promise<ReportPage> {
  const merged = mergeReportRuns(sources.runs, sources.prompts.trial);
  const lineValues = sources.days[0]!.line_values;
  if (sources.days.some(day => !isDeepStrictEqual(day.line_values, lineValues))) {
    throw new Error("The replay days were run at different line values");
  }
  if (!lineValues.includes(sources.today)) throw new Error(`Today's line ${sources.today} was not replayed`);
  const { nearLine, selected } = checkSample(sources.days, sources.runs);
  const replay = indexReplayPairs(sources.days, nearLine.min_score, nearLine.max_score);
  const sample = new Map(selected.pairs.map(pair => [pair.pair_key, pair]));
  const rulings = new Map(sources.rulings?.rulings.map(one => [one.pair_key, one.ruling]));

  const pagePair = (pair: ReplayPair): PagePair => {
    const chance = pair.judged.sampling_chance;
    if (chance <= 0) throw new Error(`Judged pair ${pair.pair_key} has no chance of being judged`);
    const standsFor = sample.has(pair.pair_key) ? selected.eligible / sample.size
      : replay.outside.has(pair.pair_key) ? 1 : 0;
    return {
      date: pair.date, cosine: pair.cosine, score: pair.rescaled_score, weight: standsFor / chance,
      together: pair.together,
      nightly: { verdict: pair.judged.verdict, verdict_swapped: pair.judged.verdict_swapped },
    };
  };
  const replayPair = (key: string) => {
    const found = replay.eligible.get(key) ?? replay.outside.get(key);
    if (!found) throw new Error(`Pair ${key} is in no trusted replay day`);
    return found;
  };

  const known = merged.cases.filter(one => one.cohort === "known");
  const paired = merged.cases.filter(one => one.cohort !== "known");
  const cases: PageCase[] = [
    ...await Promise.all(known.map(async one => ({
      id: one.id, kind: "known" as const, expected: one.expected, sides: await titleKnownSides(one, sources),
      pair: null, in_prompt: null, other_text_runs: one.other_text_runs,
    }))),
    ...paired.map(one => ({
      id: one.id, kind: "pair" as const, expected: null, sides: inReadingOrder(one.id, [one.left, one.right]),
      pair: pagePair(replayPair(one.id)), in_prompt: null, other_text_runs: one.other_text_runs,
    })),
  ];
  const held = new Set(cases.map(one => one.id));
  const addUnread = (key: string) => {
    held.add(key);
    cases.push({
      id: key, kind: "pair", expected: null, sides: null, pair: pagePair(replayPair(key)), in_prompt: null,
      other_text_runs: [],
    });
  };
  // Pairs no run read still count in the fold-line estimates, and a ruled one must be shown.
  for (const key of sample.keys()) if (!held.has(key)) addUnread(key);
  for (const pair of replay.outside.values()) {
    if (!held.has(pair.pair_key) && LINE_REPLAY_ARMS.some(arm => pair.together[arm].some(Boolean))) addUnread(pair.pair_key);
  }
  let unmatched = 0;
  for (const key of rulings.keys()) {
    if (held.has(key)) continue;
    if (replay.eligible.has(key) || replay.outside.has(key)) addUnread(key);
    else unmatched++;
  }

  const caseAt = new Map(cases.map((one, at) => [one.id, at]));
  const maxChars = new Map(merged.arms.map((arm, at) => [at, arm.reason_max_chars]));
  const readings: PageReading[] = merged.readings.map(one => ({
    arm: one.arm, judge: one.judge, case: caseAt.get(one.case_id)!, cpu: one.cpu,
    ...readPageReading(one.reading, maxChars.get(one.arm)!),
  }));

  const ruled = (id: string) => isDecided(rulings.get(id));
  const verdicts = new Map<number, (Verdict | null)[]>();
  for (const one of readings) verdicts.set(one.case, [...verdicts.get(one.case) ?? [], one.verdict]);
  const verdictOf = (reading: MatrixReading) => readPageReading(reading, Infinity).verdict;
  const repeated = merged.judges.flatMap((_, judge) => {
    const flips = merged.repeats.flatMap(one => {
      const [first, again] = [verdictOf(one.first), verdictOf(one.again)];
      return one.judge === judge && first !== null && again !== null ? [first !== again] : [];
    });
    return flips.length ? [{ judge, total: flips.length, changed: flips.filter(Boolean).length }] : [];
  });
  const unruled = queueRulings(cases.flatMap((one, at) =>
    !one.pair || one.pair.weight <= 0 || ruled(one.id) ? [] : [{
      key: one.id, weight: one.pair.weight, folds: one.pair.together.rules.some(Boolean),
      all_same: (verdicts.get(at)?.length ?? 0) > 0 && verdicts.get(at)!.every(verdict => verdict === "YES"),
    }]), sources.settings.queue_limit);
  const decided = cases.filter(one => one.pair && rulings.has(one.id) && !unruled.includes(one.id))
    .sort((a, b) => b.pair!.weight - a.pair!.weight || (a.id < b.id ? -1 : 1)).map(one => one.id);
  const queue = [...unruled, ...decided].map(id => caseAt.get(id)!);

  const needText: NearLinePairKeys[] = queue.filter(at => cases[at]!.sides === null).map(at => {
    const { pair_key, date, left_url_key, right_url_key, cosine, rescaled_score } = replayPair(cases[at]!.id);
    return { pair_key, date, left_url_key, right_url_key, cosine, rescaled_score };
  });
  const sides = await findPublishedSides(needText, sources.window_hours, sources.readDay);
  for (const [key, { left, right }] of sides) cases[caseAt.get(key)!]!.sides = inReadingOrder(key, [left, right]);

  const mirrors = markMirrored(cases, sources.settings.prompt_mirrors ?? []);
  const arms = labelArms(merged, sources.prompts.trial);
  const trial = sources.prompts.trial;
  return {
    rendered_at: renderedAt.toISOString(), rulings_version: RULINGS_VERSION,
    pick_margin: sources.settings.pick_margin, queue_limit: sources.settings.queue_limit,
    planted_case: sources.planted_case, line_values: lineValues, today: sources.today, line_arms: [...LINE_REPLAY_ARMS],
    near_line: { min_score: nearLine.min_score, max_score: nearLine.max_score, picked: sample.size, eligible: selected.eligible },
    judges: merged.judges.map(judge => ({
      ...judge, short: shortName(judge.name), quant: quantOf(judge.name),
      current: judge.models_file === sources.current_models_file,
    })),
    arms, cases, readings,
    days: sources.days.map(({ date, trusted, folded_items }) => ({ date, trusted, folded_items })),
    queue, rulings: Object.fromEntries(rulings),
    prompts: {
      trial: trial && merged.arms.some(arm => arm.system === trial.system && arm.reask === trial.reask) ? null : trial,
      live: sources.prompts.live,
    },
    mirrors, analysis: { state: "none" },
    about: { runs: merged.runs, unmatched_rulings: unmatched, repeated },
  };
}
