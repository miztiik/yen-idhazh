/** Assess one current-run input group and seal its verified preparation or typed refusal. */
import { CORPUS_SEAL_VERSION, CORPUS_VERSION, CorpusFault, CorpusObservationSchema } from "./declare-corpus-contracts";
import type { CorpusObservation, CorpusSeal, CorpusStartup } from "./declare-corpus-contracts";
import { describeCorpusSnapshot, newestCapture, summarizeCorpusAge } from "./describe-corpus-snapshot";
import { corpusStorageLimits } from "./load-corpus-settings";
import type { CorpusSettings } from "./load-corpus-settings";
import { readImportArticles } from "./read-import-articles";
import { readPlannerCandidates } from "./read-planner-candidates";
import { readSavedArticles } from "./read-saved-articles";
import { readCorpusSnapshot } from "./read-corpus-snapshot";
import type { RollingCorpus } from "./read-rolling-corpus";
import { packRollingCorpus } from "./pack-rolling-corpus";
import { rotateCorpusArticles } from "./rotate-corpus-articles";
import {
  discardPreparedCorpus, reserveCorpusScratch, resolveCorpusPaths, writeCorpusParts, writeCorpusSeal,
} from "./write-corpus-parts";

export async function runCorpusOperation(input: {
  root: string; startup: CorpusStartup; settings: CorpusSettings; maxItems?: number; signal: AbortSignal;
  force?: boolean; baseline?: RollingCorpus;
}): Promise<CorpusSeal> {
  const { startup, settings } = input;
  const paths = await resolveCorpusPaths(input.root, startup.harvest, startup.directory);
  await reserveCorpusScratch(paths.scratch);
  const deadline = AbortSignal.timeout(settings.operation_timeout_ms);
  const signal = AbortSignal.any([input.signal, deadline]);
  let baseline: RollingCorpus | undefined;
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
    baseline = input.baseline ?? await readCorpusSnapshot(paths.snapshot, settings, signal);
    observation = CorpusObservationSchema.parse({
      ...observation, ...describeCorpusSnapshot(baseline, observation.observed_at_utc, settings.capacity_rows),
    });
    const maxItems = Math.min(input.maxItems ?? settings.max_items_per_run, settings.max_items_per_run);
    if (input.force && startup.import_file === undefined) throw new CorpusFault("invalid_input");
    const intake = startup.import_file !== undefined
      ? await readImportArticles({ root: input.root, path: startup.import_file, settings, maxItems, signal })
      : startup.publication === undefined
        ? await readSavedArticles({ root: paths.input, checkoutRoot: input.root,
        startup: startup.harvest, settings, maxItems, signal })
        : await readPlannerCandidates({ root: input.root, startup, settings, maxItems, signal });
    observation = CorpusObservationSchema.parse({
      ...observation, ...(intake.noInput ? {} : intake.counts), input_coverage: intake.coverage,
    });
    if (intake.noInput) {
      observation = CorpusObservationSchema.parse({ ...observation, status: "no_input", fault_reason: "missing_input" });
    } else {
      const rotation = settings.rotation;
      const changes = rotateCorpusArticles({
        residents: [...baseline.parts.values()].flat(), candidates: intake.candidates, credit: baseline.credit,
        now: observation.observed_at_utc, force: input.force ?? false, signal,
        policy: { capacityRows: settings.capacity_rows, residenceDays: rotation.residence_days,
          graceDays: rotation.grace_days, headroomRows: Math.min(rotation.headroom_rows, settings.capacity_rows),
          minSubstanceWords: rotation.min_substance_words, nearCopyShare: rotation.near_copy_share,
          probeWords: rotation.near_copy_probe_words, phraseWords: rotation.near_copy_phrase_words,
          lengthBands: settings.length_band_words === undefined ? undefined
            : { words: settings.length_band_words, floorShare: settings.length_band_floor_share } },
      });
      observation = CorpusObservationSchema.parse({
        ...observation, quality_rejected_items: (observation.quality_rejected_items ?? 0) + changes.qualityRejected,
      });
      if (changes.newRows > 0 || changes.evictedRows > 0) {
        const packed = packRollingCorpus({
          before: baseline, members: changes.members, credit: changes.credit,
          limits: corpusStorageLimits(settings), signal,
        });
        update = await writeCorpusParts(paths.scratch, packed, signal);
        observation = CorpusObservationSchema.parse({
          ...observation, status: "prepared", rows_after: changes.members.size,
          new_rows: changes.newRows, evicted_rows: changes.evictedRows, stored_bytes: packed.storedBytes,
          newest_captured_at: newestCapture(changes.members),
          ...summarizeCorpusAge(changes.members, observation.observed_at_utc),
        });
      } else observation = CorpusObservationSchema.parse({
        ...observation, status: intake.candidates.length === 0 ? "no_eligible_articles" : "unchanged",
      });
    }
    signal.throwIfAborted();
  } catch (error) {
    const code = deadline.aborted ? "timeout" : input.signal.aborted ? "interrupted"
      : error instanceof CorpusFault ? error.code : "internal";
    observation = CorpusObservationSchema.parse({
      ...observation, ...(baseline === undefined ? {}
        : describeCorpusSnapshot(baseline, observation.observed_at_utc, settings.capacity_rows)),
      status: "failed", fault_reason: code,
      input_coverage: observation.input_coverage === "not_read" && code === "input_limit" ? "unknown" : observation.input_coverage,
    });
    update = null;
    try { await discardPreparedCorpus(paths.scratch); }
    catch { observation = CorpusObservationSchema.parse({ ...observation, fault_reason: "write_failed" }); }
  }
  try {
    return await writeCorpusSeal(paths.scratch, {
      version: CORPUS_SEAL_VERSION, observation, update,
    });
  } catch { throw new CorpusFault("write_failed"); }
}
