/** Which original input and measurement evidence belongs in this digest run record? */
import { sampleDigestEvaluationRun } from "../../../packages/common-contracts/src/sample-digest-evaluation-run";
import type { RunRecord } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import type { AdmittedDigestInput } from "./admit-digest-input";
import type { buildDigestRunManifest } from "./build-digest-run-manifest";

export type DigestRunRecordSettings = {
  revision: string;
  model: RunRecord["models"][number]["model_ref"];
  modelConfigJson: string;
  configDigests: RunRecord["config_digests"];
  evaluationEnabled: boolean;
  evaluationSampleRate: number;
};

export function buildDigestRunRecord(input: {
  admission: AdmittedDigestInput;
  settings: DigestRunRecordSettings;
  runner: string;
  completedAt: string;
  inventory: Pick<RunRecord, "site_bytes" | "site_files">;
  sameStoryFloorApplied: number | null;
}): Parameters<typeof buildDigestRunManifest>[0]["record"] {
  const { admission, settings, inventory } = input;
  const { selection, dispatchCount, items, inputs } = admission.workers;
  if (settings.revision !== admission.source.revision) {
    throw new Error("Run record settings differ from the admitted source revision");
  }
  if (inputs !== null && (settings.model.quantisation !== inputs.quantisation
    || (settings.model.sha256 !== null && settings.model.sha256 !== inputs.model_sha256))) {
    throw new Error("Run record model differs from recorded Work inputs");
  }
  const model = inputs === null ? settings.model : { ...settings.model, sha256: inputs.model_sha256 };
  const scorers = new Set(items.flatMap(({ evaluation }) =>
    evaluation === null ? [] : [evaluation.scorer_version]));
  return {
    started_at: `${selection.evaluated_at.slice(0, 19)}Z`,
    completed_at: input.completedAt,
    commit_sha: admission.source.revision,
    runner: input.runner,
    source_list_stale: false,
    models: [{ role: "summarize", model_ref: model }],
    shards: dispatchCount,
    verticals: [],
    inputs,
    ...inventory,
    evaluation_enabled: settings.evaluationEnabled && admission.faithfulnessRequested !== false,
    evaluation_sample_rate: settings.evaluationSampleRate,
    evaluation_sampled: sampleDigestEvaluationRun(admission.workers.runId, settings.evaluationSampleRate),
    scorer_version: scorers.size === 1 ? [...scorers][0]! : null,
    rank_version: `selected-articles-${selection.schema_version}-0-to-1`,
    config_digests: settings.configDigests,
    same_story_floor_applied: input.sameStoryFloorApplied,
    note: null,
  };
}
