/** What does one judge call cost on the machine that will write the verdicts? */
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  deriveEvaluationTextDigest,
  deriveUrlKey,
  EvaluationDigestDaySchema,
  type EvaluationDigestDay,
  type EvaluationDigestItem,
} from "@idhazh/common-contracts";
import { writeLogLine, writeLogText } from "@idhazh/common-contracts/write-log-line";
import {
  classifyChatReply,
  createEvaluationChatTransport,
  loadOfflineSimilarityRuntime,
  openSimilarityEvaluationServing,
  type ClassifiedChatReply,
  type EvaluationChatTransport,
  type OfflineSimilarityRuntime,
} from "./capture-similarity-evaluation";
import { compareText } from "./declare-similarity-preparation";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "./freeze-similarity-evaluation";
import { decodeUtf8 } from "./read-similarity-config";
import type { ExplanationKnobs } from "./declare-similarity-settings";

export const DEFAULT_CALLS = 100;
export const DEFAULT_BUDGET_MINUTES = 185;
export const DERIVED_SECONDS_A_CALL = 77.6;
export const BENCH_ROOT = join(REPO_ROOT, "backend", "var", "judge-bench");
export const CALLS_FILENAME = "calls.jsonl";

export const ORDER_FILE = "file" as const;
export const ORDER_SWAPPED = "swapped" as const;
export type CallOrder = typeof ORDER_FILE | typeof ORDER_SWAPPED;

export const BLOCK_SAME_PROMPT = "same-prompt" as const;
export const BLOCK_DIFFERENT_PAIRS = "different-pairs" as const;
export type CallBlock = typeof BLOCK_SAME_PROMPT | typeof BLOCK_DIFFERENT_PAIRS;

export const P90 = 0.9;

export type StopReason = "count" | "clock" | "pairs";

const STOP_SENTENCES: Readonly<Record<StopReason, string>> = {
  count: "the call count",
  clock: "the clock",
  pairs: "the day running out of pairs",
};

export type PairToJudge = {
  pair_key: string;
  left: EvaluationDigestItem;
  right: EvaluationDigestItem;
};

export type CallReading = {
  index: number;
  block: CallBlock;
  pair_key: string;
  order: CallOrder;
  prompt_tokens: number;
  cached_tokens: number | null;
  prefill_ms: number | null;
  decode_ms: number | null;
  wall_ms: number;
  completion_tokens: number;
  verdict: string;
  first_token_margin: number | null;
};

export function tokensReadOf(reading: CallReading): number | null {
  if (reading.cached_tokens === null) return null;
  return Math.max(reading.prompt_tokens - reading.cached_tokens, 0);
}

export function prefillMsPerTokenOf(reading: CallReading): number | null {
  const read = tokensReadOf(reading);
  if (reading.prefill_ms === null || read === null || read <= 0) return null;
  return reading.prefill_ms / read;
}

export type CallSeries = {
  name: string;
  unit: string;
  count: number;
  median: number | null;
  p90: number | null;
  lowest: number | null;
  highest: number | null;
};

export type WarmPrefix = {
  first_prefill_ms: number | null;
  repeat_prefill_ms: number | null;
  repeat_saving: number | null;
  cached_tokens_median: number | null;
  tokens_read_median: number | null;
  clock_says_reused: boolean | null;
  server_says_reused: boolean | null;
  agreed: boolean | null;
};

export type CallBenchSummary = {
  calls: number;
  pairs: number;
  stopped_by: StopReason;
  partial: boolean;
  cold: CallReading | null;
  prefill: CallSeries;
  decode: CallSeries;
  wall: CallSeries;
  prompt_tokens: CallSeries;
  cached_tokens: CallSeries;
  prefill_rate: CallSeries;
  margin: CallSeries;
  warm_prefix: WarmPrefix;
  derived_seconds_a_call: number;
};

export function theReplyWasTimed(reply: Pick<ClassifiedChatReply, "completionTokens" | "decodeMs">): boolean {
  return reply.completionTokens > 0 && reply.decodeMs !== null && reply.decodeMs > 0;
}

export function readingOfReply(
  rawText: string,
  options: {
    index: number;
    block: CallBlock;
    pairKey: string;
    order: CallOrder;
    wallMs: number;
    firstTokenMargin?: number | null;
    explanation?: ExplanationKnobs;
  },
): CallReading {
  const reply = classifyChatReply(rawText, options.explanation);
  const timed = theReplyWasTimed(reply);
  return {
    index: options.index,
    block: options.block,
    pair_key: options.pairKey,
    order: options.order,
    prompt_tokens: reply.promptTokens,
    cached_tokens: reply.cachedTokens,
    prefill_ms: timed ? reply.prefillMs : null,
    decode_ms: timed ? reply.decodeMs : null,
    wall_ms: options.wallMs,
    completion_tokens: reply.completionTokens,
    verdict: reply.verdict ?? "",
    first_token_margin: options.firstTokenMargin ?? null,
  };
}

export function pairsFromDay(day: EvaluationDigestDay, limit: number): PairToJudge[] {
  const byKey = new Map<string, EvaluationDigestItem>();
  for (const item of day.items) {
    byKey.set(deriveUrlKey(item.source_url), item);
  }
  const sortedKeys = [...byKey.keys()].sort(compareText);
  const built: PairToJudge[] = [];
  for (let i = 0; i < sortedKeys.length; i++) {
    for (let j = i + 1; j < sortedKeys.length; j++) {
      const leftKey = sortedKeys[i]!;
      const rightKey = sortedKeys[j]!;
      const left = byKey.get(leftKey)!;
      const right = byKey.get(rightKey)!;
      if (left.source_id === right.source_id) continue;
      built.push({
        pair_key: deriveEvaluationTextDigest(leftKey + rightKey),
        left,
        right,
      });
    }
  }
  built.sort((a, b) => compareText(a.pair_key, b.pair_key));
  return built.slice(0, Math.max(0, limit));
}

export function formatReadingJsonLine(reading: CallReading): string {
  const ordered = Object.fromEntries(
    Object.entries(reading).sort(([a], [b]) => compareText(a, b)),
  );
  return `${JSON.stringify(ordered)}\n`;
}

export async function readCallReadings(path: string): Promise<CallReading[]> {
  const content = decodeUtf8(await readFile(resolve(path)));
  return content
    .split(/\r?\n/)
    .filter(line => line.trim().length > 0)
    .map(line => JSON.parse(line) as CallReading);
}

export function percentile(values: readonly number[], share: number): number | null {
  if (values.length === 0) return null;
  const ranked = [...values].sort((a, b) => a - b);
  return ranked[Math.ceil(share * ranked.length) - 1] ?? null;
}

function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const ranked = [...values].sort((a, b) => a - b);
  const mid = Math.floor(ranked.length / 2);
  return ranked.length % 2 === 1
    ? ranked[mid]!
    : (ranked[mid - 1]! + ranked[mid]!) / 2;
}

export function seriesOf(name: string, unit: string, values: readonly (number | null)[]): CallSeries {
  const present = values.filter((value): value is number => value !== null);
  return {
    name,
    unit,
    count: present.length,
    median: medianOf(present),
    p90: percentile(present, P90),
    lowest: present.length > 0 ? Math.min(...present) : null,
    highest: present.length > 0 ? Math.max(...present) : null,
  };
}

export function warmPrefixOf(readings: readonly CallReading[]): WarmPrefix {
  const first = readings[0] ?? null;
  const repeat = readings[1] ?? null;
  const spread = readings.filter(row => row.block === BLOCK_DIFFERENT_PAIRS);

  let saving: number | null = null;
  let clockSays: boolean | null = null;
  if (
    first !== null
    && repeat !== null
    && first.prefill_ms !== null
    && repeat.prefill_ms !== null
    && first.prefill_ms > 0
  ) {
    saving = (first.prefill_ms - repeat.prefill_ms) / first.prefill_ms;
    clockSays = saving >= 0.5;
  }

  const cached = seriesOf("cached tokens", "tokens", spread.map(row => row.cached_tokens));
  const read = seriesOf("tokens read", "tokens", spread.map(row => tokensReadOf(row)));
  const serverSays = cached.median === null ? null : cached.median > 0;
  const agreed = clockSays === null || serverSays === null ? null : clockSays === serverSays;
  return {
    first_prefill_ms: first?.prefill_ms ?? null,
    repeat_prefill_ms: repeat?.prefill_ms ?? null,
    repeat_saving: saving,
    cached_tokens_median: cached.median,
    tokens_read_median: read.median,
    clock_says_reused: clockSays,
    server_says_reused: serverSays,
    agreed,
  };
}

export function summariseReadings(
  readings: readonly CallReading[],
  stoppedBy: StopReason = "count",
): CallBenchSummary {
  const warm = readings.slice(1);
  return {
    calls: readings.length,
    pairs: new Set(readings.map(row => row.pair_key)).size,
    stopped_by: stoppedBy,
    partial: stoppedBy !== "count",
    cold: readings[0] ?? null,
    prefill: seriesOf("prefill", "ms", warm.map(row => row.prefill_ms)),
    decode: seriesOf("decode", "ms", warm.map(row => row.decode_ms)),
    wall: seriesOf("wall clock", "ms", warm.map(row => row.wall_ms)),
    prompt_tokens: seriesOf("prompt tokens", "tokens", warm.map(row => row.prompt_tokens)),
    cached_tokens: seriesOf("cached tokens", "tokens", warm.map(row => row.cached_tokens)),
    prefill_rate: seriesOf("prefill", "ms a token read", warm.map(row => prefillMsPerTokenOf(row))),
    margin: seriesOf("first-token margin", "probability", warm.map(row => row.first_token_margin)),
    warm_prefix: warmPrefixOf(readings),
    derived_seconds_a_call: DERIVED_SECONDS_A_CALL,
  };
}

function formatNumber(value: number | null, places = 1): string {
  if (value === null) return "-";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  });
}

function formatSecondsAndMinutes(milliseconds: number | null): string {
  if (milliseconds === null) return "-";
  const seconds = milliseconds / 1000;
  return `${formatNumber(seconds, 1)} s (${formatNumber(seconds / 60, 1)} min)`;
}

function renderSeriesRow(series: CallSeries): string {
  return `| ${series.name} | ${series.unit} | ${series.count} | ${formatNumber(series.median)} | ${formatNumber(series.p90)} | ${formatNumber(series.lowest)} | ${formatNumber(series.highest)} |`;
}

function renderColdCall(cold: CallReading | null): string {
  if (cold === null) return "No call was taken.";
  return `Wall clock ${formatSecondsAndMinutes(cold.wall_ms)}, prefill ${formatNumber(cold.prefill_ms)} ms, decode ${formatNumber(cold.decode_ms)} ms, over ${cold.prompt_tokens} prompt tokens.`;
}

function renderAgreement(prefix: WarmPrefix): string {
  if (prefix.agreed === null) {
    return "One of the two said nothing, so this run settles it neither way.";
  }
  if (prefix.agreed && prefix.clock_says_reused) {
    return "Yes. Both say the prefix is reused, so the instruction block is read once a shard.";
  }
  if (prefix.agreed) {
    return "Yes. Both say nothing is reused, so every call pays the whole prompt.";
  }
  return "**No.** The clock wins: `cached_tokens` is what the server claims and prefill is what it spent. Treat the reused tokens as not reused until a run shows the clock moving.";
}

export function renderCallSummary(
  summary: CallBenchSummary,
  conditions: Readonly<Record<string, string>>,
): string {
  const prefix = summary.warm_prefix;
  const saving = prefix.repeat_saving === null ? null : prefix.repeat_saving * 100;
  const lines = [
    "## Conditions",
    "",
    "| | |",
    "| --- | --- |",
    ...Object.entries(conditions).map(([name, value]) => `| ${name} | ${value} |`),
    "",
    "**The processor is part of the reading.** Prefill varies up to 3.9 times across the",
    "machines GitHub hands this repository, on these exact weights",
    "([the-processor-lottery.md](the-processor-lottery.md)), so a bound sized off one",
    "draw is several times wrong on another. The row above names the draw this run got.",
    "",
    "## What the run did",
    "",
    `- **${summary.calls} calls over ${summary.pairs} pairs.** Stopped by ${STOP_SENTENCES[summary.stopped_by]}${summary.partial ? ", so this reading is partial" : ""}.`,
    "- **Call 1 is the cold call** and is reported below rather than averaged in.",
    `- Every figure below stands on the ${Math.max(summary.calls - 1, 0)} warm calls after it.`,
    "",
    "## The figures",
    "",
    "| Series | Unit | Readings | Median | p90 | Lowest | Highest |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    renderSeriesRow(summary.wall),
    renderSeriesRow(summary.prefill),
    renderSeriesRow(summary.decode),
    renderSeriesRow(summary.prompt_tokens),
    renderSeriesRow(summary.cached_tokens),
    renderSeriesRow(summary.prefill_rate),
    renderSeriesRow(summary.margin),
    "",
    `**A typical call costs ${formatSecondsAndMinutes(summary.wall.median)} of wall clock, and the slowest tenth cost ${formatSecondsAndMinutes(summary.wall.p90)} or more.** The derivation this replaces said ${summary.derived_seconds_a_call} s a call.`,
    "",
    `**The cold call.** ${renderColdCall(summary.cold)}`,
    "",
    "## Is the instruction block read once a shard or once a call?",
    "",
    `- **The stopwatch.** The first call prefilled in ${formatNumber(prefix.first_prefill_ms)} ms and the immediate repeat of the same prompt in ${formatNumber(prefix.repeat_prefill_ms)} ms, a saving of ${formatNumber(saving)} percent.`,
    `- **The server's own claim.** Over the different-pairs block it reported a median ${formatNumber(prefix.cached_tokens_median)} tokens reused and ${formatNumber(prefix.tokens_read_median)} tokens actually read.`,
    `- **Do they agree?** ${renderAgreement(prefix)}`,
    "",
  ];
  return `${lines.join("\n")}\n`;
}

function buildConditions(
  options: {
    runner: string;
    dayPath: string | null;
    calls: number;
    budgetMinutes: number;
    pairs: number;
  },
  runtime: OfflineSimilarityRuntime,
): Record<string, string> {
  const cpuModel = cpus()[0]?.model?.trim() || "not reported by this host";
  return {
    Processor: cpuModel,
    Runner: options.runner,
    Weights: `\`${runtime.modelRef.file}\`, id \`${runtime.modelRef.id}\``,
    "Observed weights SHA-256": runtime.modelRef.sha256 ?? "not recorded",
    "Judge prompt": `sha256 \`${runtime.stamp.prompt_digest.slice(0, 16)}\``,
    Grammar: `sha256 \`${runtime.stamp.grammar_digest.slice(0, 16)}\``,
    "Judge policy": runtime.stamp.judge_policy_version,
    "Day the pairs came from": options.dayPath ? `\`${options.dayPath}\`` : "re-rendered, not recorded",
    "Pairs available": String(options.pairs),
    "Calls asked for": String(options.calls),
    Clock: `${options.budgetMinutes} minutes`,
  };
}

export async function runMeasureJudgeCallCli(
  argv: readonly string[],
  io: {
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    transport?: EvaluationChatTransport;
  } = {},
): Promise<number> {
  const writeOut = io.stdout ?? (text => process.stdout.write(text));
  const writeErr = io.stderr ?? writeLogText;

  if (argv.includes("--help") || argv.includes("-h")) {
    writeOut(
      "Usage: measure-judge-call-cli [--day <digest.json>] [--config-dir <path>] [--calls <n>] [--budget-minutes <m>] [--readings <calls.jsonl>] [--page <out.md>] [--runner <label>] [--report]\n"
      + "Live calls require the shared serving task prepared from the staged judge preset. --report does not open a model.\n",
    );
    return 0;
  }

  let parsedArgs: ReturnType<typeof parseArgs>;
  try {
    parsedArgs = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        day: { type: "string" },
        "config-dir": { type: "string" },
        calls: { type: "string" },
        "budget-minutes": { type: "string" },
        readings: { type: "string" },
        page: { type: "string" },
        runner: { type: "string" },
        report: { type: "boolean" },
      },
    });
  } catch (error) {
    writeErr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }

  const values = parsedArgs.values as Record<string, string | boolean | undefined>;
  const configDir = typeof values["config-dir"] === "string" ? values["config-dir"] : DEFAULT_CONFIG_DIR;
  const calls = typeof values.calls === "string" ? Number(values.calls) : DEFAULT_CALLS;
  const budgetMinutes = typeof values["budget-minutes"] === "string" ? Number(values["budget-minutes"]) : DEFAULT_BUDGET_MINUTES;
  if (!Number.isInteger(calls) || calls < 1 || !Number.isFinite(budgetMinutes) || budgetMinutes <= 0) {
    writeErr("--calls must be a positive integer and --budget-minutes must be positive\n");
    return 2;
  }
  const readingsPath = resolve(typeof values.readings === "string" ? values.readings : join(BENCH_ROOT, CALLS_FILENAME));
  const runner = typeof values.runner === "string" ? values.runner : "a developer machine";
  const dayPath = typeof values.day === "string" ? values.day : null;
  const reportOnly = values.report === true;

  if (!reportOnly && dayPath === null) {
    writeErr("--day names the published day the pairs come from\n");
    return 2;
  }
  const live = !reportOnly && io.transport === undefined
    ? await openSimilarityEvaluationServing({ configDir, repoRoot: REPO_ROOT }) : undefined;
  const runtime = live?.runtime ?? await loadOfflineSimilarityRuntime(configDir);
  let summary: CallBenchSummary;

  if (reportOnly) {
    summary = summariseReadings(await readCallReadings(readingsPath));
  } else {
    const day = EvaluationDigestDaySchema.parse(JSON.parse(decodeUtf8(await readFile(resolve(dayPath!)))));
    const wantedPairs = Math.ceil(calls / 2);
    const available = pairsFromDay(day, wantedPairs);
    const budgetMs = budgetMinutes * 60_000;
    await mkdir(dirname(readingsPath), { recursive: true });
    await writeFile(readingsPath, "", "utf8");

    const transport = io.transport ?? createEvaluationChatTransport(live!.client, runtime.timeoutMs);
    const readings: CallReading[] = [];
    const startedRun = performance.now();
    let index = 0;
    outer: for (let position = 0; position < available.length; position++) {
      const pair = available[position]!;
      const block: CallBlock = position === 0 ? BLOCK_SAME_PROMPT : BLOCK_DIFFERENT_PAIRS;
      const orders: readonly CallOrder[] = position === 0 ? [ORDER_FILE, ORDER_FILE] : [ORDER_FILE, ORDER_SWAPPED];
      for (const order of orders) {
        if (index >= calls || performance.now() - startedRun >= budgetMs) {
          break outer;
        }
        const [left, right] = order === ORDER_FILE ? [pair.left, pair.right] : [pair.right, pair.left];
        const requestJson = JSON.stringify(runtime.buildRequest(left.summary, right.summary));
        const callStart = performance.now();
        const rawReply = await transport(requestJson);
        const wallMs = performance.now() - callStart;
        const reading = readingOfReply(rawReply, {
          index,
          block,
          pairKey: pair.pair_key,
          order,
          wallMs,
          explanation: runtime.judge.explanation,
        });
        await appendFile(readingsPath, formatReadingJsonLine(reading), "utf8");
        readings.push(reading);
        writeOut(`call ${reading.index + 1} ${reading.block} ${reading.order} ${formatNumber(reading.wall_ms / 1000, 1)} s\n`);
        index += 1;
      }
    }

    const stoppedBy: StopReason = readings.length >= calls
      ? "count"
      : performance.now() - startedRun >= budgetMs
        ? "clock"
        : "pairs";
    summary = summariseReadings(readings, stoppedBy);
  }

  const body = renderCallSummary(
    summary,
    buildConditions({ runner, dayPath, calls, budgetMinutes, pairs: summary.pairs }, runtime),
  );
  writeOut(body);
  if (typeof values.page === "string") {
    const pagePath = resolve(values.page);
    await mkdir(dirname(pagePath), { recursive: true });
    await writeFile(pagePath, body, "utf8");
  }
  return 0;
}

if (import.meta.main) {
  runMeasureJudgeCallCli(process.argv.slice(2)).then(
    code => process.exit(code),
    (error: unknown) => {
      writeLogLine(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
