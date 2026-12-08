/** Assess one current-run input group and seal its verified preparation or typed refusal. */
import { CORPUS_VERSION, CorpusFault, CorpusObservationSchema } from "./declare-corpus-contracts";
import type { CorpusObservation, CorpusSeal, CorpusStartup } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";
import { loadCorpusPublishers } from "./load-corpus-publishers";
import { readSavedArticles } from "./read-saved-articles";
import { readCorpusSnapshot } from "./read-corpus-snapshot";
import type { VerifiedCorpus } from "./read-corpus-snapshot";
import { prepareCorpusUpdate } from "./prepare-corpus-update";
import {
  discardPreparedCorpus, reserveCorpusScratch, resolveCorpusPaths, writeCorpusParts, writeCorpusSeal,
} from "./write-corpus-parts";

function snapshotReading(baseline: VerifiedCorpus) {
  const snapshot = baseline.snapshot;
  const captures = baseline.parts.flatMap(part => part.rows.map(row => row.captured_at));
  return {
    rows_before: snapshot.rows, rows_after: snapshot.rows, new_rows: 0, evicted_rows: 0,
    newest_captured_at: captures.length === 0 ? null : captures.reduce((a, b) => Date.parse(a) > Date.parse(b) ? a : b),
    stored_bytes: snapshot.parts.reduce((sum, part) => sum + part.bytes, 0),
    rotation_month: snapshot.rotation_month, capacity_rows: snapshot.month_capacity_rows,
    monthly_refresh_percent: snapshot.month_refresh_percent,
    month_target_rows: snapshot.month_capacity_rows === null || snapshot.month_refresh_percent === null
      ? null : Math.floor(snapshot.month_capacity_rows * snapshot.month_refresh_percent / 100),
    month_replaced_after: snapshot.rotation_month === null ? null : snapshot.evicted_keys_this_month.length,
  };
}

export async function runCorpusOperation(input: {
  root: string; startup: CorpusStartup; settings: CorpusSettings; maxItems?: number; signal: AbortSignal;
}): Promise<CorpusSeal> {
  const { startup, settings } = input;
  const paths = await resolveCorpusPaths(input.root, startup.harvest, startup.directory);
  await reserveCorpusScratch(paths.scratch);
  const deadline = AbortSignal.timeout(settings.operation_timeout_ms);
  const signal = AbortSignal.any([input.signal, deadline]);
  let baseline: VerifiedCorpus | undefined;
  let observation: CorpusObservation = CorpusObservationSchema.parse({
    version: CORPUS_VERSION,
    run_id: startup.harvest.run_id, attempt: startup.harvest.attempt, git_sha: startup.harvest.git_sha,
    digest_date: startup.harvest.digest_date, trigger: startup.harvest.trigger,
    observed_at_utc: new Date().toISOString(), status: "failed", input_coverage: "not_read", fault_reason: null,
    rows_before: null, rows_after: null, new_rows: null, evicted_rows: null, newest_captured_at: null, stored_bytes: null,
    rotation_month: null, capacity_rows: null, monthly_refresh_percent: null, month_target_rows: null, month_replaced_after: null,
    observed_items: null, eligible_articles: null, invalid_items: null, fetch_failed_items: null,
    extract_failed_items: null, quality_rejected_items: null, truncated_candidates: null,
  });
  let update: CorpusSeal["update"] = null;
  try {
    baseline = await readCorpusSnapshot(paths.snapshot, settings, signal);
    observation = CorpusObservationSchema.parse({ ...observation, ...snapshotReading(baseline) });
    const intake = await readSavedArticles({
      root: paths.input, checkoutRoot: input.root, startup: startup.harvest, settings,
      maxItems: Math.min(input.maxItems ?? settings.max_items_per_run, settings.max_items_per_run), signal,
    });
    observation = CorpusObservationSchema.parse({
      ...observation, ...(intake.noInput ? {} : intake.counts), input_coverage: intake.coverage,
    });
    if (intake.noInput) {
      observation = CorpusObservationSchema.parse({ ...observation, status: "no_input", fault_reason: "missing_input" });
    } else {
      const month = observation.observed_at_utc.slice(0, 7);
      const publishersByFeed = await loadCorpusPublishers(input.root, signal);
      const prepared = prepareCorpusUpdate({
        baseline, candidates: intake.candidates, publishersByFeed, settings, month, signal,
      });
      if (prepared.status === "prepared") {
        update = { prepared_month: month, ...await writeCorpusParts(paths.scratch, prepared, signal) };
        observation = CorpusObservationSchema.parse({
          ...observation, ...snapshotReading({ ...baseline, snapshot: prepared.snapshot, parts: prepared.parts }),
          rows_before: baseline.snapshot.rows, new_rows: prepared.newRows, evicted_rows: prepared.evictedRows,
          status: "prepared",
        });
      } else observation = CorpusObservationSchema.parse({ ...observation, status: prepared.status });
    }
    signal.throwIfAborted();
  } catch (error) {
    const code = deadline.aborted ? "timeout" : input.signal.aborted ? "interrupted"
      : error instanceof CorpusFault ? error.code : "internal";
    observation = CorpusObservationSchema.parse({
      ...observation, ...(baseline === undefined ? {} : snapshotReading(baseline)),
      status: "failed", fault_reason: code,
      input_coverage: observation.input_coverage === "not_read" && code === "input_limit" ? "unknown" : observation.input_coverage,
    });
    update = null;
    try { await discardPreparedCorpus(paths.scratch); }
    catch { observation = CorpusObservationSchema.parse({ ...observation, fault_reason: "write_failed" }); }
  }
  try {
    return await writeCorpusSeal(paths.scratch, {
      version: CORPUS_VERSION, observation, baseline_manifest_sha256: baseline?.manifestSha256 ?? null, update,
    });
  } catch { throw new CorpusFault("write_failed"); }
}
