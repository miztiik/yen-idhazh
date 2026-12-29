/** Replay Judge bound advice from named saved attempts without writing state. */
import { stat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AccountingDaySchema, RunIdSchema } from "@idhazh/common-contracts";
import { writeLogText } from "@idhazh/common-contracts/write-log-line";
import {
  openCouncilLedgerReader,
  readPrivateRawDay,
  type LedgerRegistration,
  type LedgerRowContract,
  type StoredLedgerRow,
} from "@idhazh/ledger-file-writer";
import { z } from "zod";
import {
  boundAt,
  compatibleBounds,
  confirmBound,
  discoverBound,
  type BoundDecision,
  type FrozenAdvice,
} from "./advise-similarity-bounds";
import { adviceGrid, decimalAdd, drawableAdvice, type Interval } from "./cut-advice-intervals";
import { compareInvocations, PAIR_LEDGER, THRESHOLD_LEDGER } from "./declare-similarity-history";
import {
  numericallyEqual,
  PAIR_ROW_VERSION,
  SimilarityPairRowSchema,
  type SimilarityPairRow,
} from "./declare-similarity-pair-row";
import { compareText, type DrawAttempt } from "./declare-similarity-preparation";
import {
  readStoredThreshold,
  SimilarityThresholdRowSchema,
  type SimilarityThresholdRow,
  type ThresholdSide,
} from "./declare-similarity-threshold-row";
import { fitThresholdCurve, scoreAt, thresholdPull } from "./fit-threshold-curve";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "./freeze-similarity-evaluation";
import { decodeUtf8 } from "./read-similarity-config";
import {
  readSimilarityReviewSettings,
  type ReviewJudgeKnobs,
} from "./read-similarity-preparation-settings";
import { adviceInputs, selectAdviceWindow, type AdviceInputs, type AdviceReview } from "./select-advice-evidence";
import { evidenceDays, lookbackDays } from "./select-threshold-evidence";

export type ReplayAttempt = DrawAttempt;

const LedgerRegistrySchema = z.object({
  families: z.array(z.object({
    name: z.string(),
    lifecycle_status: z.enum(["active", "paused", "retired"]),
    ledgers: z.array(z.object({
      name: z.string(),
      grain: z.string(),
      prefix: z.array(z.string()).nullable(),
    })),
  })),
});

const KNOWN_PAIR_ROW_VERSIONS = [PAIR_ROW_VERSION, "2026-12-11", "2026-12-10", "2026-11-30", "2026-11-18"] as const;
const KNOWN_THRESHOLD_ROW_VERSIONS = ["2026-12-11", "2026-12-10", "2026-11-30", "2026-11-29", "2026-11-18"] as const;

function makeVersionedContracts<T extends object>(
  versions: readonly string[],
  schema: z.ZodType<T>,
): LedgerRowContract<T>[] {
  return versions.map(schemaVersion => ({
    schemaVersion,
    schema,
  }));
}

export function parseReplayAttempt(date: string, runId: string, attempt: number): ReplayAttempt {
  if (!AccountingDaySchema.safeParse(date).success) {
    throw new Error("the reviewed digest date must be YYYY-MM-DD UTC");
  }
  if (!RunIdSchema.safeParse(runId).success) {
    throw new Error("a Council run ID must be YYYY-MM-DD-number");
  }
  const opened = runId.slice(0, 10);
  if (!AccountingDaySchema.safeParse(opened).success || opened < date) {
    throw new Error("a Council run cannot open before the UTC digest it reviews");
  }
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new Error("an attempt must be positive");
  }
  return { date, run_id: runId, attempt };
}

function attemptKeyString(key: ReplayAttempt): string {
  return `${key.date}/${key.run_id}/${key.attempt}`;
}

export function checkReplayOrder(attempts: readonly ReplayAttempt[]): void {
  const uniqueKeys = new Set(attempts.map(attemptKeyString));
  if (attempts.length === 0 || uniqueKeys.size !== attempts.length) {
    throw new Error("name at least one exact attempt and do not repeat it");
  }
  for (let index = 1; index < attempts.length; index++) {
    const first = attempts[index - 1]!;
    const later = attempts[index]!;
    if (first.date > later.date || compareInvocations(first, later) > 0) {
      throw new Error("attempts must be in UTC digest and Council run order");
    }
  }
}

async function resolveJudgeLedgerRegistration(
  configDir: string,
  ledgerName: typeof PAIR_LEDGER | typeof THRESHOLD_LEDGER,
): Promise<LedgerRegistration> {
  const raw = JSON.parse(decodeUtf8(await readFile(resolve(configDir, "ledgers.json"))));
  const registry = LedgerRegistrySchema.parse(raw);
  const family = registry.families.find(entry => entry.name === "content-similarity-judge");
  const ledger = family?.ledgers.find(entry => entry.name === ledgerName);
  if (!family || !ledger || ledger.grain !== "raw-and-compact" || ledger.prefix === null) {
    throw new Error(`${ledgerName} must be registered under content-similarity-judge`);
  }
  return {
    name: ledgerName,
    family: family.name,
    lifecycle_status: family.lifecycle_status,
    grain: "raw-and-compact",
    prefix: ledger.prefix,
  };
}

type LoadedAttemptRows<T> = {
  rows: readonly T[];
  writtenAtMs: number | null;
};

function settleRawAttemptBatches<T>(
  files: readonly { writtenAtMs: number; fileId: string; rows: readonly StoredLedgerRow<Record<string, unknown>>[] }[],
  businessKey: (row: T) => string,
  parseRow: (cells: Record<string, unknown>) => T,
): LoadedAttemptRows<T> {
  const ordered = [...files].sort((a, b) => a.writtenAtMs - b.writtenAtMs || compareText(a.fileId, b.fileId));
  // Within one attempt, a newer file of the same unit replaces an earlier write of that unit,
  // and first-wins settles duplicate business keys within a batch (matching ledger.settle_rows).
  const byUnit = new Map<string, StoredLedgerRow<Record<string, unknown>>[]>();
  for (const file of ordered) {
    const unitId = file.rows[0]?.identity.unit_id;
    if (unitId !== undefined) {
      byUnit.set(unitId, [...file.rows]);
    }
  }
  const seenKeys = new Set<string>();
  const settled: T[] = [];
  for (const batch of byUnit.values()) {
    for (const entry of batch) {
      const parsed = parseRow(entry.row);
      const key = businessKey(parsed);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        settled.push(parsed);
      }
    }
  }
  return {
    rows: settled,
    writtenAtMs: ordered.at(-1)?.writtenAtMs ?? null,
  };
}

async function readExactJudgeAttempts<T extends object>(input: {
  stateDir: string;
  configDir: string;
  repoRoot: string;
  ledgerName: typeof PAIR_LEDGER | typeof THRESHOLD_LEDGER;
  attempts: readonly ReplayAttempt[];
  acceptedVersions: readonly string[];
  rowSchema: z.ZodType<T>;
  parseRow: (raw: Record<string, unknown>, key: ReplayAttempt) => T;
  businessKey: (row: T) => string;
}): Promise<Map<string, LoadedAttemptRows<T>>> {
  const registration = await resolveJudgeLedgerRegistration(input.configDir, input.ledgerName);
  const contracts = makeVersionedContracts(input.acceptedVersions, input.rowSchema);
  const wantedByKey = new Map(input.attempts.map(key => [attemptKeyString(key), key]));
  const loaded = new Map<string, LoadedAttemptRows<T>>();

  const uniqueDays = [...new Set(input.attempts.map(key => key.date))].sort(compareText);
  const fallbackDays = new Set<string>();

  let rawAllParquet = true;
  for (const day of uniqueDays) {
    const dayWanted = input.attempts.filter(key => key.date === day);
    const rawMatched = new Map<string, { writtenAtMs: number; fileId: string; rows: StoredLedgerRow<T>[] }[]>();
    let rawReadable = true;
    try {
      for await (const checked of readPrivateRawDay(input.stateDir, registration, day, contracts)) {
        const writer = checked.envelope.identity;
        const candidateKey = `${day}/${writer.run_id}/${writer.attempt}`;
        if (!wantedByKey.has(candidateKey)) continue;
        for (const held of checked.rows) {
          if (
            held.identity.covers !== day
            || held.identity.run_id !== writer.run_id
            || held.identity.attempt !== writer.attempt
            || held.identity.ledger !== input.ledgerName
          ) {
            throw new Error(`${input.ledgerName} row identity differs from attempt: ${candidateKey}`);
          }
        }
        const list = rawMatched.get(candidateKey) ?? [];
        list.push({
          writtenAtMs: checked.envelope.written_at_ms,
          fileId: checked.envelope.file_id,
          rows: checked.rows,
        });
        rawMatched.set(candidateKey, list);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("row identity differs from attempt")) {
        throw error;
      }
      // Older physical column layouts or JSON-lines files fall back to openCouncilLedgerReader.
      rawReadable = false;
      rawAllParquet = false;
    }

    if (rawReadable) {
      for (const [keyStr, files] of rawMatched.entries()) {
        const targetAttempt = wantedByKey.get(keyStr)!;
        loaded.set(
          keyStr,
          settleRawAttemptBatches(
            files.map(f => ({
              writtenAtMs: f.writtenAtMs,
              fileId: f.fileId,
              rows: f.rows as unknown as StoredLedgerRow<Record<string, unknown>>[],
            })),
            input.businessKey,
            cells => input.parseRow(cells, targetAttempt),
          ),
        );
      }
    }
    if (dayWanted.some(key => !loaded.has(attemptKeyString(key)))) {
      fallbackDays.add(day);
    }
  }

  const remaining = input.attempts.filter(key => !loaded.has(attemptKeyString(key)));
  if (remaining.length === 0) return loaded;

  const councilReader = openCouncilLedgerReader(input.repoRoot, input.configDir, input.stateDir);
  const result = await councilReader(
    input.ledgerName,
    [...fallbackDays].sort(compareText),
    rawAllParquet ? { packedOnly: true } : { exactAttempts: remaining },
  );
  if (!result.complete) {
    throw new Error(`${input.ledgerName} has unreadable or lost required partitions`);
  }
  const grouped = new Map<string, T[]>();
  for (const entry of result.rows) {
    const keyObj: ReplayAttempt = { date: entry.date, run_id: entry.run_id, attempt: entry.attempt };
    const keyStr = attemptKeyString(keyObj);
    if (!wantedByKey.has(keyStr) || loaded.has(keyStr)) continue;
    const list = grouped.get(keyStr) ?? [];
    list.push(input.parseRow(entry.row, keyObj));
    grouped.set(keyStr, list);
  }
  for (const [keyStr, rows] of grouped.entries()) {
    loaded.set(keyStr, { rows, writtenAtMs: null });
  }
  return loaded;
}

export type SavedReview = {
  attempt: ReplayAttempt;
  history: SimilarityThresholdRow;
  returned: readonly SimilarityPairRow[];
  lower_reference: number;
};

export async function readSavedReviews(
  stateDir: string,
  attempts: readonly ReplayAttempt[],
  options: { configDir?: string; repoRoot?: string } = {},
): Promise<SavedReview[]> {
  checkReplayOrder(attempts);
  const resolvedState = resolve(stateDir);
  let stateStats: Awaited<ReturnType<typeof stat>>;
  try {
    stateStats = await stat(resolvedState);
  } catch {
    throw new Error("the named frozen state root is not a directory");
  }
  if (!stateStats.isDirectory()) {
    throw new Error("the named frozen state root is not a directory");
  }

  const configDir = resolve(options.configDir ?? DEFAULT_CONFIG_DIR);
  const repoRoot = resolve(options.repoRoot ?? REPO_ROOT);

  const [historiesSettled, verdictsSettled] = await Promise.allSettled([
    readExactJudgeAttempts<SimilarityThresholdRow>({
      stateDir: resolvedState,
      configDir,
      repoRoot,
      ledgerName: THRESHOLD_LEDGER,
      attempts,
      acceptedVersions: KNOWN_THRESHOLD_ROW_VERSIONS,
      rowSchema: SimilarityThresholdRowSchema,
      parseRow: (cells, key) => {
        const row = readStoredThreshold(cells, key);
        SimilarityThresholdRowSchema.parse(row);
        return row;
      },
      businessKey: row => row.run_id,
    }),
    readExactJudgeAttempts<SimilarityPairRow>({
      stateDir: resolvedState,
      configDir,
      repoRoot,
      ledgerName: PAIR_LEDGER,
      attempts,
      acceptedVersions: KNOWN_PAIR_ROW_VERSIONS,
      rowSchema: SimilarityPairRowSchema,
      parseRow: (cells, key) => {
        const normalized = cells.tokens_in === undefined
          ? { ...cells, tokens_in: null, tokens_out: null }
          : cells;
        const row = SimilarityPairRowSchema.parse(normalized);
        if (row.date !== key.date || row.run_id !== key.run_id) {
          throw new Error(`pair-verdicts payload does not name its attempt: ${attemptKeyString(key)}`);
        }
        return row;
      },
      businessKey: row => `${row.run_id}/${row.work_part_index}/${row.pair_key}`,
    }),
  ]);
  if (historiesSettled.status === "rejected") throw historiesSettled.reason;
  if (verdictsSettled.status === "rejected") throw verdictsSettled.reason;
  const histories = historiesSettled.value;
  const verdicts = verdictsSettled.value;

  const reviews: SavedReview[] = [];
  let lastWritten = 0;
  for (const key of attempts) {
    const keyStr = attemptKeyString(key);
    const saved = histories.get(keyStr);
    if (saved === undefined || saved.rows.length !== 1) {
      throw new Error(`expected one exact saved threshold-history row: ${keyStr}`);
    }
    const history = saved.rows[0]!;
    if (history.date !== key.date || history.run_id !== key.run_id) {
      throw new Error(`threshold-history payload does not name its attempt: ${keyStr}`);
    }
    const pairs = verdicts.get(keyStr);
    const rows = pairs === undefined ? [] : pairs.rows;
    if (saved.writtenAtMs !== null) {
      if (saved.writtenAtMs < lastWritten) {
        throw new Error(`raw settlements are out of UTC write order: ${keyStr}`);
      }
      if (pairs !== undefined && pairs.writtenAtMs !== null && pairs.writtenAtMs > saved.writtenAtMs) {
        throw new Error(`pair verdicts were written after the selected settlement: ${keyStr}`);
      }
      lastWritten = saved.writtenAtMs;
    }
    if (
      (history.pairs_returned !== null && history.pairs_returned !== rows.length)
      || (rows.length === 0 && history.pairs_returned !== 0)
    ) {
      throw new Error(`exact saved pair verdicts are missing or incomplete: ${keyStr}`);
    }
    const lower = rows.length > 0 ? rows[0]!.lower_threshold_in_force : history.lower_threshold_before;
    if (
      rows.some(row => row.lower_threshold_in_force !== lower)
      || !numericallyEqual(lower, history.lower_threshold_before)
    ) {
      throw new Error(`lower sampling references disagree on the exact attempt: ${keyStr}`);
    }
    reviews.push({
      attempt: key,
      history,
      returned: rows,
      lower_reference: lower,
    });
  }
  return reviews;
}

export type ScoreGap = {
  low: number;
  high: number;
  yes: number;
  no: number;
  reason: "missing" | "mixed" | "opposite";
};

export type AdviceEvidenceSummary = {
  window_nights: number;
  dates: readonly string[];
  yes: number;
  no: number;
  below_reference: number;
  at_or_above_reference: number;
};

export type ReplayBoundAdvice = {
  side: ThresholdSide;
  reference: number;
  target_yes_share: number;
  status: "hold" | "checking" | "recommend";
  reason: string | null;
  evidence: AdviceEvidenceSummary | null;
  fresh_evidence: AdviceEvidenceSummary | null;
  full_fit_crossing: number | null;
  crossing_range: readonly [number, number] | null;
  gap: ScoreGap | null;
  candidate: number | null;
  next_step: number | null;
  supported_dates: readonly string[];
};

export type LiveDecision = {
  before: number;
  after: number;
  target_yes_share: number;
  usable_pairs: number;
  first_evidence_date: string | null;
  estimate: number | null;
  held_because: z.infer<typeof HoldReasonSchema>;
};
const HoldReasonSchema = z.enum([
  "none",
  "not_enough_evidence",
  "fit_failed",
  "within_ignore_range",
  "waiting_for_second_night",
]);

export type BoundComparison = {
  advice: ReplayBoundAdvice;
  live: LiveDecision;
};

export type ReviewedAttempt = {
  attempt: ReplayAttempt;
  returned_pairs: number;
  lower: BoundComparison;
  upper: BoundComparison;
};

export type MovementSummary = {
  actions: number;
  first_action: ReplayAttempt | null;
  utc_days_from_first_review: number | null;
  reversals: readonly ReplayAttempt[];
};

export type AdviceReplay = {
  config_version: string;
  upper_reference_source: "explicit_legacy_reference";
  live_count_gate_under_selected_config: number;
  consecutive_dates_required: number;
  reviews: readonly ReviewedAttempt[];
  movement: {
    lower: { confirmed_advice: MovementSummary; recorded_live_moves: MovementSummary };
    upper: { confirmed_advice: MovementSummary; recorded_live_moves: MovementSummary };
  };
};

function summarizeRows(rows: readonly SimilarityPairRow[], nights: number, reference: number): AdviceEvidenceSummary {
  const yes = rows.filter(row => row.verdict === "YES").length;
  const below = rows.filter(row => row.similarity_score < reference).length;
  const dates = [...new Set(rows.map(row => row.date))].sort(compareText);
  return {
    window_nights: nights,
    dates,
    yes,
    no: rows.length - yes,
    below_reference: below,
    at_or_above_reference: rows.length - below,
  };
}

function classifySliceGap(
  intervals: readonly Interval[],
  rows: readonly SimilarityPairRow[],
  expected: "YES" | "NO",
): ScoreGap | null {
  for (const [low, high] of intervals) {
    const matching = rows.filter(row => low <= row.similarity_score && row.similarity_score < high);
    const yes = matching.filter(row => row.verdict === "YES").length;
    const no = matching.filter(row => row.verdict === "NO").length;
    if (matching.length === 0) return { low, high, yes, no, reason: "missing" };
    if (yes > 0 && no > 0) return { low, high, yes, no, reason: "mixed" };
    if ((expected === "YES" ? yes : no) === 0) return { low, high, yes, no, reason: "opposite" };
  }
  return null;
}

function computeNextStep(
  side: ThresholdSide,
  reference: number,
  candidate: number,
  extreme: number,
  review: AdviceReview,
  config: ReviewJudgeKnobs,
): number | null {
  const grid = adviceGrid(reference, config.draw.slice_width);
  const tick = grid.tickFor(side, candidate);
  if (tick === 0) return null;
  const rules = config.thresholds;
  const outward = side === "upper" ? tick > 0 : tick < 0;
  const distance = Math.abs(decimalAdd(grid.edge(Math.abs(tick)), -reference));
  const cap = distance > rules.far_gap
    ? rules.far_gap_step
    : outward
      ? rules.widening_step
      : rules.narrowing_step;
  const maxSteps = Math.floor((cap + 1e-12) / config.draw.slice_width);
  const steps = Math.min(Math.abs(tick), maxSteps);
  if (steps === 0) return null;
  const edge = grid.edge(tick > 0 ? steps : -steps);
  const qualifies = side === "upper" ? edge >= extreme : edge <= extreme;
  const lower = side === "lower" ? edge : review.lower;
  const upper = side === "upper" ? edge : review.upper;
  return qualifies && drawableAdvice(lower, upper, config) ? edge : null;
}

type ReplayFrozenState = {
  frozen: FrozenAdvice;
  view: ReplayBoundAdvice;
};

function buildReplayBoundDecision(
  side: ThresholdSide,
  inputs: AdviceInputs,
  config: ReviewJudgeKnobs,
  pull: number,
  previousPending: ReplayFrozenState | undefined,
): { decision: BoundDecision; view: ReplayBoundAdvice; nextPending: ReplayFrozenState | undefined } {
  const baseBound = boundAt(side, inputs.review, config);

  if (previousPending !== undefined) {
    const confirmed = confirmBound(previousPending.frozen, baseBound, inputs, config);
    const prevView = previousPending.view;
    if (confirmed.advice.reason === "confirmation_reference_changed" || confirmed.advice.reason === "confirmation_target_changed") {
      return {
        decision: confirmed,
        view: {
          side,
          reference: confirmed.advice.reference,
          target_yes_share: confirmed.advice.target,
          status: "hold",
          reason: confirmed.advice.reason,
          evidence: null,
          fresh_evidence: null,
          full_fit_crossing: null,
          crossing_range: null,
          gap: null,
          candidate: null,
          next_step: null,
          supported_dates: [],
        },
        nextPending: undefined,
      };
    }
    if (confirmed.advice.reason === "retry_not_confirmation") {
      const retryView: ReplayBoundAdvice = {
        ...prevView,
        fresh_evidence: null,
        status: "checking",
        reason: "retry_not_confirmation",
      };
      return {
        decision: confirmed,
        view: retryView,
        nextPending: { frozen: confirmed.frozen!, view: retryView },
      };
    }
    if (confirmed.advice.reason === "confirmation_not_consecutive" || confirmed.advice.reason === "confirmation_reading_changed") {
      return {
        decision: confirmed,
        view: {
          ...prevView,
          fresh_evidence: null,
          status: "hold",
          reason: confirmed.advice.reason,
          next_step: null,
          gap: classifySliceGap(previousPending.frozen.intervals, [], previousPending.frozen.expected),
        },
        nextPending: undefined,
      };
    }

    // Fresh confirmation evaluation: compute fresh_evidence and detailed gap if held.
    const groups = new Map<string, string>();
    const links = new Map<string, Set<string>>();
    for (const row of inputs.rows) {
      const l = links.get(row.left_url_key) ?? new Set<string>();
      const r = links.get(row.right_url_key) ?? new Set<string>();
      links.set(row.left_url_key, l);
      links.set(row.right_url_key, r);
      if (row.verdict === "YES") {
        l.add(row.right_url_key);
        r.add(row.left_url_key);
      }
    }
    for (const root of links.keys()) {
      if (groups.has(root)) continue;
      groups.set(root, root);
      const stack = [root];
      while (stack.length > 0) {
        for (const neighbor of links.get(stack.pop()!)!) {
          if (!groups.has(neighbor)) {
            groups.set(neighbor, root);
            stack.push(neighbor);
          }
        }
      }
    }
    const excluded = new Set(
      [...previousPending.frozen.used].flatMap(key => (groups.has(key) ? [groups.get(key)!] : [])),
    );
    const freshRows = inputs.rows.filter(
      row => row.date === inputs.review.date
        && !excluded.has(groups.get(row.left_url_key)!)
        && !excluded.has(groups.get(row.right_url_key)!)
        && previousPending.frozen.intervals.some(([low, high]) => low <= row.similarity_score && row.similarity_score < high),
    );
    const freshSummary = summarizeRows(freshRows, 1, prevView.reference);
    if (confirmed.frozen === undefined) {
      return {
        decision: confirmed,
        view: {
          ...prevView,
          fresh_evidence: freshSummary,
          status: "hold",
          reason: confirmed.advice.reason,
          next_step: null,
          gap: classifySliceGap(previousPending.frozen.intervals, freshRows, previousPending.frozen.expected),
        },
        nextPending: undefined,
      };
    }
    const updatedView: ReplayBoundAdvice = {
      ...prevView,
      fresh_evidence: freshSummary,
      status: confirmed.advice.status,
      reason: confirmed.advice.reason,
      supported_dates: confirmed.advice.supportedDates,
    };
    return {
      decision: confirmed,
      view: updatedView,
      nextPending: confirmed.advice.status === "checking"
        ? { frozen: confirmed.frozen, view: updatedView }
        : undefined,
    };
  }

  const discovered = discoverBound(side, inputs, config, pull);
  if (inputs.reading === null) {
    return {
      decision: discovered,
      view: {
        side,
        reference: discovered.advice.reference,
        target_yes_share: discovered.advice.target,
        status: "hold",
        reason: discovered.advice.reason,
        evidence: null,
        fresh_evidence: null,
        full_fit_crossing: null,
        crossing_range: null,
        gap: null,
        candidate: null,
        next_step: null,
        supported_dates: [],
      },
      nextPending: undefined,
    };
  }

  const grid = adviceGrid(baseBound.reference, config.draw.slice_width);
  const window = selectAdviceWindow(inputs, grid, config);
  const evidence = summarizeRows(window.near, window.nights, grid.reference);
  if (window.gap !== null) {
    return {
      decision: discovered,
      view: {
        side,
        reference: baseBound.reference,
        target_yes_share: baseBound.target,
        status: "hold",
        reason: discovered.advice.reason,
        evidence,
        fresh_evidence: null,
        full_fit_crossing: null,
        crossing_range: null,
        gap: { low: window.gap[0], high: window.gap[1], yes: 0, no: 0, reason: "missing" },
        candidate: null,
        next_step: null,
        supported_dates: [],
      },
      nextPending: undefined,
    };
  }

  const fitCrossing = (rows: readonly SimilarityPairRow[]) => {
    const scores = rows.map(row => row.similarity_score);
    const answers = rows.map(row => Number(row.verdict === "YES"));
    if (!answers.some(Boolean) || answers.every(Boolean)) return null;
    const curve = fitThresholdCurve(scores, answers, pull, config.thresholds.pull_spread);
    return curve === null ? null : scoreAt(curve, baseBound.target);
  };
  const fullCrossing = fitCrossing(window.near);
  const crossings: number[] = fullCrossing === null ? [] : [fullCrossing];
  if (fullCrossing !== null && discovered.advice.reason !== "crossing_not_bracketed") {
    for (const remaining of window.omissions()) {
      const c = fitCrossing(remaining);
      if (c === null) break;
      const bracketed = remaining.some(r => r.similarity_score < c && r.verdict !== "YES")
        && remaining.some(r => r.similarity_score > c && r.verdict === "YES");
      if (!bracketed) break;
      crossings.push(c);
    }
  }
  const allOmissionsSucceeded = fullCrossing !== null
    && !discovered.advice.reason?.startsWith("omission_both")
    && !discovered.advice.reason?.startsWith("omission_fit")
    && !discovered.advice.reason?.startsWith("omission_crossing")
    && discovered.advice.reason !== "both_verdicts_required"
    && discovered.advice.reason !== "fit_failed"
    && discovered.advice.reason !== "crossing_not_bracketed";
  const crossingRange: readonly [number, number] | null = allOmissionsSucceeded && crossings.length > 0
    ? [Math.min(...crossings), Math.max(...crossings)]
    : null;
  const extreme = crossingRange === null ? null : (side === "upper" ? crossingRange[1] : crossingRange[0]);

  let detailedGap: ScoreGap | null = null;
  if (discovered.advice.gap !== null) {
    const [low, high] = discovered.advice.gap;
    const expected: "YES" | "NO" = low < grid.reference ? "YES" : "NO";
    if (discovered.advice.reason === "omission_unsupported_slice") {
      for (const remaining of window.omissions()) {
        const candidateGap = classifySliceGap([[low, high]], remaining, expected);
        if (candidateGap !== null) {
          detailedGap = candidateGap;
          break;
        }
      }
    }
    detailedGap ??= classifySliceGap([[low, high]], window.near, expected);
  }

  const nextStep = discovered.advice.candidate !== null && extreme !== null
    ? computeNextStep(side, baseBound.reference, discovered.advice.candidate, extreme, inputs.review, config)
    : null;

  const view: ReplayBoundAdvice = {
    side,
    reference: baseBound.reference,
    target_yes_share: baseBound.target,
    status: discovered.advice.status,
    reason: discovered.advice.reason,
    evidence,
    fresh_evidence: null,
    full_fit_crossing: fullCrossing,
    crossing_range: crossingRange,
    gap: detailedGap,
    candidate: discovered.advice.candidate,
    next_step: nextStep,
    supported_dates: discovered.advice.supportedDates,
  };
  return {
    decision: discovered,
    view,
    nextPending: discovered.advice.status === "checking" && discovered.frozen !== undefined
      ? { frozen: discovered.frozen, view }
      : undefined,
  };
}

function extractLiveDecision(row: SimilarityThresholdRow, side: ThresholdSide): LiveDecision {
  return {
    before: row[`${side}_threshold_before`],
    after: row[`${side}_threshold_after`],
    target_yes_share: row[`${side}_share_level`],
    usable_pairs: row[`${side}_usable_pairs_used`],
    first_evidence_date: row[`${side}_window_first_date`],
    estimate: row[`${side}_estimate`],
    held_because: row[`${side}_held_because`],
  };
}

function utcDaysBetween(startDay: string, endDay: string): number {
  const startMs = Date.parse(`${startDay}T00:00:00Z`);
  const endMs = Date.parse(`${endDay}T00:00:00Z`);
  return Math.round((endMs - startMs) / 86_400_000);
}

function buildMovementSummary(
  changes: readonly [ReplayAttempt, number][],
  firstReviewDate: string,
): MovementSummary {
  const moves = changes.filter(([, delta]) => delta !== 0);
  const first = moves[0]?.[0] ?? null;
  const elapsed = first === null ? null : utcDaysBetween(firstReviewDate, first.date);
  const reversals: ReplayAttempt[] = [];
  for (let index = 1; index < moves.length; index++) {
    const [, prevDelta] = moves[index - 1]!;
    const [attempt, currDelta] = moves[index]!;
    if ((prevDelta > 0) !== (currDelta > 0)) {
      reversals.push(attempt);
    }
  }
  return {
    actions: moves.length,
    first_action: first,
    utc_days_from_first_review: elapsed,
    reversals,
  };
}

function compareBoundMovement(
  reviews: readonly ReviewedAttempt[],
  side: ThresholdSide,
): { confirmed_advice: MovementSummary; recorded_live_moves: MovementSummary } {
  const recorded: [ReplayAttempt, number][] = [];
  const replayed: [ReplayAttempt, number][] = [];
  for (const review of reviews) {
    const bound = review[side];
    recorded.push([review.attempt, bound.live.after - bound.live.before]);
    if (bound.advice.status === "recommend" && bound.advice.candidate !== null) {
      replayed.push([review.attempt, bound.advice.candidate - bound.advice.reference]);
    }
  }
  const firstDate = reviews[0]!.attempt.date;
  return {
    confirmed_advice: buildMovementSummary(replayed, firstDate),
    recorded_live_moves: buildMovementSummary(recorded, firstDate),
  };
}

export function replaySavedReviews(
  saved: readonly SavedReview[],
  options: {
    config: ReviewJudgeKnobs;
    legacyUpperReference: number;
  },
): AdviceReplay {
  checkReplayOrder(saved.map(entry => entry.attempt));
  if (!Number.isFinite(options.legacyUpperReference) || options.legacyUpperReference < -1 || options.legacyUpperReference > 1) {
    throw new Error("the explicit legacy upper reference must be a finite score from -1 to 1");
  }

  const knownByDay = new Map<string, SavedReview>();
  const reviews: ReviewedAttempt[] = [];
  let lowerPending: ReplayFrozenState | undefined;
  let upperPending: ReplayFrozenState | undefined;
  const rules = options.config.thresholds;
  const maxWindow = rules.max_window_nights ?? rules.window_nights;

  for (const one of saved) {
    const day = one.attempt.date;
    const windowDays = evidenceDays(day, maxWindow);
    const priorPairs = windowDays
      .slice(0, -1)
      .flatMap(priorDay => knownByDay.get(priorDay)?.returned ?? []);
    const priorHistory = lookbackDays(day, rules.pull_window_nights)
      .flatMap(priorDay => {
        const found = knownByDay.get(priorDay);
        return found ? [found.history] : [];
      });

    const review: AdviceReview = {
      date: day,
      lower: one.lower_reference,
      upper: options.legacyUpperReference,
      returned: one.returned,
      prior: priorPairs,
    };
    const inputs = adviceInputs(review, options.config);
    const compatibleHistory = inputs.reading === null
      ? []
      : priorHistory.filter(
        row => row.judge_model === inputs.reading![0].judge_model
          && row.judge_policy_version === inputs.reading![0].judge_policy_version,
      );
    const lowerPull = thresholdPull(compatibleHistory, "lower", day, rules);
    const upperPull = thresholdPull(compatibleHistory, "upper", day, rules);

    const lowerStep = buildReplayBoundDecision("lower", inputs, options.config, lowerPull, lowerPending);
    const upperStep = buildReplayBoundDecision("upper", inputs, options.config, upperPull, upperPending);
    const checked = compatibleBounds(review, lowerStep.decision, upperStep.decision, options.config);

    let lowerView = lowerStep.view;
    let upperView = upperStep.view;
    lowerPending = lowerStep.nextPending;
    upperPending = upperStep.nextPending;

    if (checked.lower.advice.status === "hold" && lowerStep.decision.advice.status !== "hold") {
      lowerView = {
        ...lowerView,
        status: "hold",
        reason: checked.lower.advice.reason,
        next_step: null,
      };
      lowerPending = undefined;
    }
    if (checked.upper.advice.status === "hold" && upperStep.decision.advice.status !== "hold") {
      upperView = {
        ...upperView,
        status: "hold",
        reason: checked.upper.advice.reason,
        next_step: null,
      };
      upperPending = undefined;
    }

    reviews.push({
      attempt: one.attempt,
      returned_pairs: one.returned.length,
      lower: {
        advice: lowerView,
        live: extractLiveDecision(one.history, "lower"),
      },
      upper: {
        advice: upperView,
        live: extractLiveDecision(one.history, "upper"),
      },
    });
    knownByDay.set(day, one);
  }

  return {
    config_version: options.config.version,
    upper_reference_source: "explicit_legacy_reference",
    live_count_gate_under_selected_config: rules.minimum_usable_pairs,
    consecutive_dates_required: rules.nights_running_required,
    reviews,
    movement: {
      lower: compareBoundMovement(reviews, "lower"),
      upper: compareBoundMovement(reviews, "upper"),
    },
  };
}

const USAGE = [
  "Usage: replay-threshold-advice-cli --state-root <path> --config-dir <path> --legacy-upper-reference <score> --review <DIGEST_UTC> <RUN> <ATTEMPT> [--review ...]",
].join("\n");

export async function runReplayThresholdAdviceCli(
  argv: readonly string[],
  io: {
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    repoRoot?: string;
  } = {},
): Promise<number> {
  const writeOut = io.stdout ?? (text => process.stdout.write(text));
  const writeErr = io.stderr ?? writeLogText;

  if (argv.includes("--help") || argv.includes("-h")) {
    writeOut(`${USAGE}\n`);
    return 0;
  }

  let stateRoot: string | null = null;
  let configDir: string | null = null;
  let legacyUpperRaw: string | null = null;
  const rawReviews: [string, string, string][] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--state-root") {
      stateRoot = argv[++i] ?? null;
    } else if (token === "--config-dir") {
      configDir = argv[++i] ?? null;
    } else if (token === "--legacy-upper-reference") {
      legacyUpperRaw = argv[++i] ?? null;
    } else if (token === "--review") {
      const day = argv[++i];
      const run = argv[++i];
      const attempt = argv[++i];
      if (day === undefined || run === undefined || attempt === undefined) {
        writeErr("replay refused: --review requires DIGEST_UTC RUN ATTEMPT\n");
        return 2;
      }
      rawReviews.push([day, run, attempt]);
    } else {
      writeErr(`replay refused: unknown argument ${JSON.stringify(token)}\n`);
      return 2;
    }
  }

  if (!stateRoot || !configDir || legacyUpperRaw === null || rawReviews.length === 0) {
    writeErr(`replay refused: --state-root, --config-dir, --legacy-upper-reference, and at least one --review are required\n`);
    return 2;
  }

  const legacyUpperReference = Number(legacyUpperRaw);
  if (!Number.isFinite(legacyUpperReference)) {
    writeErr("replay refused: --legacy-upper-reference must be a finite number\n");
    return 2;
  }

  try {
    const { judge } = await readSimilarityReviewSettings(resolve(configDir));
    const attempts = rawReviews.map(([day, run, attemptStr]) => {
      if (!/^\d+$/.test(attemptStr)) {
        throw new Error("an attempt must be positive");
      }
      return parseReplayAttempt(day, run, Number(attemptStr));
    });
    const saved = await readSavedReviews(stateRoot, attempts, {
      configDir,
      repoRoot: io.repoRoot ?? REPO_ROOT,
    });
    const result = replaySavedReviews(saved, {
      config: judge,
      legacyUpperReference,
    });
    writeOut(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof Error && "code" in error && typeof (error as { code?: unknown }).code === "string") {
      writeErr(`replay could not open a required input: ${error.name}\n`);
      return 2;
    }
    writeErr(`replay refused: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

if (import.meta.main) {
  runReplayThresholdAdviceCli(process.argv.slice(2)).then(
    code => process.exit(code),
    () => process.exit(2),
  );
}
