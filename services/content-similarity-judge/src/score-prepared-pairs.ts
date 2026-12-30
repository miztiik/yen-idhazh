/** Retain the prepared shard's complete readings, costs and deadline partials. */
import { stringify } from "csv-stringify/sync";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import {
  councilDestination, councilHostUptimeMs, measureBytes, PreparedWorkRefused,
} from "@idhazh/serve-pipeline-apis/council-files";
import { SimilarityResultSchema, SimilarityStartupSchema } from "./declare-similarity-shard";
import type { SimilarityStartup } from "./declare-similarity-shard";
import { beginDrawReading } from "./observe-similarity-draw";
import { DRAW_COLUMNS, readPreparedPairs } from "./read-prepared-pairs";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { loadSimilarityConfig } from "./read-similarity-config";
import { readSimilaritySummaries } from "./read-similarity-summaries";
import { RUNNER_COLUMNS, RUNNER_VERSION } from "./declare-similarity-runner-row";
import { IncompletePair, meter, chatPairReader, ChatDeadline } from "./score-chat-pair";
import type { Meter, SimilarityChatTransport } from "./score-chat-pair";
import type { TreeTransport } from "./judge-tree-cases";
import { openTreeShard } from "./open-tree-shard";

const csv = (columns: string[], rows: object[]) => Buffer.from(stringify(rows, {
  header: true, columns, cast: { boolean: value => value ? "True" : "False" },
}));
const oldestDay = Date.parse("0001-01-01T00:00:00Z");
const canaryRunner = (index: number, date: string, shards: number) =>
  (index + 1 + (Date.parse(`${date}T00:00:00Z`) - oldestDay) / 86_400_000) % shards;

/** The stored row keeps the cleaned note; the run log records which reading's note was changed. */
function reportCleanedReasons(
  subject: Record<string, string>,
  readings: Record<"forward" | "swapped", { reason_cleaned: boolean; reason_other_characters: boolean }>,
) {
  for (const [order, { reason_cleaned, reason_other_characters }] of Object.entries(readings)) {
    if (reason_cleaned) {
      writeEventLine({ event: "similarity_reason_cleaned", ...subject, order, other_characters: reason_other_characters });
    }
  }
}

function addCost(total: Meter, slice: Meter) {
  total.calls += slice.calls;
  total.tokensIn += slice.tokensIn;
  total.tokensOut += slice.tokensOut;
  total.seconds += slice.seconds;
  total.longest = Math.max(total.longest, slice.longest);
}

export async function prepareSimilarityJudge(
  root: string, input: SimilarityStartup,
  transport: (
    request: Parameters<SimilarityChatTransport>[0] | Parameters<TreeTransport>[0], signal?: AbortSignal,
  ) => ReturnType<SimilarityChatTransport>,
) {
  const startup = SimilarityStartupSchema.parse(input);
  const { identity, trial } = startup;
  const admittedDeadline = performance.now() + Math.max(0, startup.deadline_uptime_ms - councilHostUptimeMs() - 1_000);
  const [prep, config] = await Promise.all([
    readPreparedPairs(root, identity, trial, identity.preparation_sha256),
    loadSimilarityConfig(root, startup),
  ]);
  if (prep.total > config.judge.draw.pair_budget) throw new PreparedWorkRefused("Similarity draw exceeds its committed budget");
  const verdictPath = `${prep.invocation}/${prep.slots.verdict}`;
  const runnerPath = `${prep.invocation}/${prep.slots.runner}`;
  await councilDestination(root, verdictPath);
  await councilDestination(root, runnerPath);
  const { date, run_id, shard, shards } = identity;
  const keys = new Set(prep.rows.flatMap(row => [row.left_url_key, row.right_url_key]));
  const summaries = await readSimilaritySummaries(root, date, config.windowHours, keys);
  const judgeTree = await openTreeShard({ root, startup, prep, config, transport, deadlineMs: admittedDeadline });
  return {
    identity,
    judgeTree,
    async judge(remainingMs: number | undefined, signal: AbortSignal) {
      const deadline = remainingMs === undefined
        ? admittedDeadline : Math.min(admittedDeadline, performance.now() + remainingMs);
      const reader = chatPairReader(config, deadline, signal, transport);
      const stamp = reader.stamp;
      const judged: Array<Record<string, unknown>> = [];
      const canaries = new Map<string, unknown[]>();
      const canaryReasons = new Map<string, [string | null, string | null]>();
      const drawnCost = meter();
      const canaryCost = meter();
      let valid = 0, agreed = 0, unclear = 0, unreadable = 0, refused = 0, timedOut = 0;
      let outcome: "completed" | "nothing_to_do" | "stopped_on_deadline" =
        prep.rows.length === 0 ? "nothing_to_do" : "completed";
      let endDraw: Awaited<ReturnType<typeof beginDrawReading>> | undefined;
      let verdictCreated = false;
      async function writeVerdicts() {
        const bytes = csv([...DRAW_COLUMNS], judged);
        const slot = await councilDestination(root, verdictPath, verdictCreated);
        signal.throwIfAborted();
        await writeAtomically(slot, bytes);
        verdictCreated = true;
        return measureBytes(bytes);
      }
      try {
        for (const [index, pair] of config.canaries.entries()) {
          if (canaryRunner(index, date, shards) !== shard) continue;
          reader.checkTime();
          try {
            const { forward, swapped, spent } = await reader.readPair(pair.left.summary, pair.right.summary);
            addCost(canaryCost, spent);
            reportCleanedReasons({ canary_id: pair.id }, { forward, swapped });
            canaries.set(pair.id, [forward.verdict, swapped.verdict, null, null, forward.sent || null, shard]);
            if (forward.reason !== null || swapped.reason !== null) {
              canaryReasons.set(pair.id, [forward.reason, swapped.reason]);
            }
            if (forward.verdict !== pair.expected || swapped.verdict !== pair.expected) {
              writeEventLine({ event: "similarity_canary_disagreed" });
            }
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof ChatDeadline || error instanceof IncompletePair && error.deadline) throw new ChatDeadline();
            writeEventLine({ event: "similarity_canary_failed" });
          }
        }
        for (const row of prep.rows) {
          reader.checkTime();
          endDraw ??= await beginDrawReading();
          const left = summaries.get(row.left_url_key);
          const right = summaries.get(row.right_url_key);
          if (left === undefined || right === undefined) { unreadable++; continue; }
          let pair: Awaited<ReturnType<typeof reader.readPair>>;
          try { pair = await reader.readPair(left, right); }
          catch (error) {
            if (!(error instanceof IncompletePair)) throw error;
            addCost(drawnCost, error.cost);
            if (error.timedOut) timedOut++;
            if (error.deadline) throw new ChatDeadline();
            continue;
          }
          const { forward, swapped, spent } = pair;
          addCost(drawnCost, spent);
          reportCleanedReasons({ pair_key: row.pair_key }, { forward, swapped });
          const held = forward.verdict !== null && swapped.verdict !== null;
          const agrees = held && forward.verdict === swapped.verdict;
          if (held) valid++; else refused++;
          if (agrees) agreed++;
          if (agrees && forward.verdict === "UNCLEAR") unclear++;
          judged.push({
            ...row, version: row.version, ...stamp,
            verdict: forward.verdict, verdict_swapped: swapped.verdict,
            verdict_reason: forward.reason, verdict_swapped_reason: swapped.reason,
            readings_agree: agrees, grammar_applied: held,
            first_token_margin: forward.margin, first_token_probabilities: forward.window,
            decode_seconds: spent.seconds, tokens_in: spent.usage ? spent.tokensIn : null,
            tokens_out: spent.usage ? spent.tokensOut : null,
          });
          if (judged.length % config.judge.flush_every_pairs === 0) await writeVerdicts();
        }
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof ChatDeadline)) throw error;
        if (prep.rows.length !== 0) outcome = "stopped_on_deadline";
      }
      const rates = endDraw === undefined
        ? { drawn_pairs_per_minute: null, cgroup_nr_throttled: null, cgroup_throttled_usec: null }
        : await endDraw(judged.length);
      const verdict_file = await writeVerdicts();
      const report = {
        version: RUNNER_VERSION, ...stamp, judge_model: drawnCost.calls > 0 ? stamp.judge_model : null,
        date, run_id, work_part_index: shard, pairs_dealt: prep.rows.length, pairs_valid: valid,
        pairs_agreed: agreed, pairs_unreadable: unreadable, pairs_refused: refused,
        pairs_abandoned: prep.rows.length - judged.length - unreadable, pairs_timed_out: timedOut,
        disagreement_rate: valid === 0 ? null : (valid - agreed) / valid,
        unclear_rate: agreed === 0 ? null : unclear / agreed,
        first_token_margin_median: null,
        decode_seconds_total: drawnCost.calls > 0 ? drawnCost.seconds : null,
        decode_seconds_max: drawnCost.calls > 0 ? drawnCost.longest : null,
        canary_answers: canaries.size === 0 ? null : canonicalSimilarityJson(Object.fromEntries(canaries), false),
        canary_reasons: canaryReasons.size === 0 ? null : canonicalSimilarityJson(Object.fromEntries(canaryReasons), false),
      };
      const runner = csv([...RUNNER_COLUMNS], [report]);
      const slot = await councilDestination(root, runnerPath);
      signal.throwIfAborted();
      await writeAtomically(slot, runner);
      signal.throwIfAborted();
      addCost(drawnCost, canaryCost);
      return SimilarityResultSchema.parse({
        ...identity, ...rates, outcome, verdict_file, runner_file: measureBytes(runner),
        model_calls: drawnCost.calls, tokens_in: drawnCost.tokensIn, tokens_out: drawnCost.tokensOut,
        model_seconds: drawnCost.seconds,
      });
    },
  };
}
export type SimilarityJudge = Awaited<ReturnType<typeof prepareSimilarityJudge>>;
