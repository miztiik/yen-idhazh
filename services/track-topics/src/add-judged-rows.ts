/** Which judge rows does a run's describe or score stage add to its telemetry, without ever failing the run? */
import { join } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { auditJudgedCases } from "./audit-judged-cases";
import { buildMetricRows } from "./build-metric-rows";
import { SCORER_AUDIT_METRIC } from "./declare-join-scorer";
import { loadQualitySettings } from "./declare-quality-settings";
import type { TopicMap } from "./declare-topic-contracts";
import { loadTrackTopicsSettings } from "./declare-topic-settings";
import type { TreeRevision } from "./declare-tree-stage-contracts";
import type { EventFacts } from "./declare-view-facts";
import { digestTreeSetting } from "./digest-tree-setting";
import { createStoryEncoder } from "./encode-story-texts";
import { createGenerator } from "./generate-text";
import { appendMetricRows, readMetricRows } from "./hold-metric-rows";
import type { TreeDecisions } from "./hold-tree-decisions";
import { writeTreeRows } from "./hold-tree-rows";
import type { KeptStoryFacts } from "./keep-story-facts";
import { loadMetricRegistry } from "./load-metric-registry";
import { readTreeHistory } from "./read-judged-cases";
import { addFactNames, readSettingsInForce } from "./read-settings-in-force";
import { scoreJudgedTree } from "./score-judged-tree";

type RunInput = { root: string; telemetry: string; map: TopicMap; date: string; runId: string; signal: AbortSignal };

async function orWarn(what: string, signal: AbortSignal, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    signal.throwIfAborted();
    // Only the error's name: a message could quote a story.
    writeLogLine(`::warning title=Topic judging::${what} failed (${error instanceof Error ? error.name : "unknown"})`);
  }
}

/** The describe stage's rows: how far the topic model, a second family, agrees with the judge. */
export const addAuditRows = (input: RunInput) => orWarn("The second-family audit", input.signal, async () => {
  const { root, date, signal } = input;
  const { judged } = await loadQualitySettings(root);
  if (judged === null) return;
  const [{ generate, model }, preset, history, settings] = await Promise.all([
    createGenerator(root), readServingPreset({ configRoot: join(root, "config") }),
    readTreeHistory(root, date, judged.lookback_days),
    loadTrackTopicsSettings(root).then(committed => readSettingsInForce(root, committed, date)),
  ]);
  const audit = await auditJudgedCases({
    root, judged, date, history, signal, auditor: { model_id: model.model_id, arch: preset.entry.arch, generate },
    scorer: settings.scorer ?? null,
  });
  if (audit === null) return;
  await appendMetricRows(input.telemetry, buildMetricRows({
    registry: await loadMetricRegistry(root), values: audit.values, date, runId: input.runId, population: "live",
    settingDigest: digestTreeSetting(input.map.recipe, settings), judgeFingerprint: audit.fingerprint,
  }));
});

/** The score stage's rows: judged scores, the cases drawn for tonight and the setting trials. */
export const addJudgedRows = (
  input: RunInput & {
    encoderBinding: string; decisions: TreeDecisions; revisions?: readonly TreeRevision[];
    eventFacts?: readonly EventFacts[]; frozenFacts?: readonly KeptStoryFacts[];
  },
) =>
  orWarn("Scoring the judged tree", input.signal, async () => {
    const { root, signal } = input;
    const quality = await loadQualitySettings(root);
    if (quality.judged === null) return;
    // The replay joins names as the live tree did.
    const settings = await addFactNames(root, await loadTrackTopicsSettings(root));
    const audited = (await readMetricRows(input.telemetry))
      ?.find(row => row.metric_id === SCORER_AUDIT_METRIC && row.run_id === input.runId);
    const judging = await scoreJudgedTree({
      root, map: input.map, decisions: input.decisions.joins, relations: input.decisions.links,
      revisions: input.revisions ?? [], settings, quality,
      registry: await loadMetricRegistry(root), date: input.date, runId: input.runId, signal,
      audit: audited === undefined ? null : { numerator: audited.numerator, denominator: audited.denominator },
      eventFacts: input.eventFacts ?? [], frozenFacts: input.frozenFacts ?? [],
      encoder: await createStoryEncoder({ root, settings, bindingFile: join(root, input.encoderBinding), signal }),
    });
    if (judging === null) return;
    await writeTreeRows(input.telemetry, { cases: judging.cases, trials: judging.trials });
    await appendMetricRows(input.telemetry, judging.metrics);
  });
