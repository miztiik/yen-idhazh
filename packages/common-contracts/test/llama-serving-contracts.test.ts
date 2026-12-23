import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readSealedDigestSelection } from "../src/read-sealed-digest-selection";
import {
  COUNCIL_OBSERVED_SELECTION_VERSION, COUNCIL_SELECTION_VERSION, CouncilSelectionSchema, type CouncilSelection,
} from "../src/schemas/council-worker.schema";
import {
  DIGEST_MODEL_OBSERVATION_SELECTION_VERSION, DIGEST_STAGE_EVIDENCE_VERSION,
  DigestSelectionEvidenceSchema, ObservedDigestSelectionEvidenceSchema, type DigestSelectionEvidence,
} from "../src/schemas/digest-stage-evidence.schema";
import {
  LLAMA_SERVING_CONTRACT_VERSION, LlamaModelPresetSchema, ModelObservationSchema, type ModelObservation,
} from "../src/schemas/llama-serving.schema";
import {
  DIGEST_SELECTED_ARTICLES_VERSION, type DigestSelectedArticlesArtifact,
} from "../src/schemas/selected-article.schema";

const preset = {
  version: LLAMA_SERVING_CONTRACT_VERSION,
  summarizer: {
    id: "selected-model", arch: "example", quantisation: "Q4", repo: "fixtures/models", file: "weights.gguf",
    server: { "--ctx-size": 4096 }, sampling: {}, request_timeout_minutes: 1,
  },
};

const weights: ModelObservation["files"][0] = {
  repo: preset.summarizer.repo, file: preset.summarizer.file, revision: "a".repeat(40),
  byte_count: 7, content_id: { kind: "sha256", digest: "b".repeat(64) },
};
const observation: ModelObservation = {
  version: LLAMA_SERVING_CONTRACT_VERSION,
  models_file: "models/selected.json", preset_sha256: "c".repeat(64), model_id: preset.summarizer.id,
  files: [weights],
};

test("live presets select a source, not a byte identity", () => {
  expect(LlamaModelPresetSchema.parse(preset).summarizer.file).toBe(weights.file);
  expect(LlamaModelPresetSchema.safeParse({
    ...preset, summarizer: { ...preset.summarizer, revision: weights.revision },
  }).success).toBe(false);
  expect(LlamaModelPresetSchema.safeParse({
    ...preset, summarizer: { ...preset.summarizer, companion_files: [{ repo: weights.repo, file: "../head.gguf" }] },
  }).success).toBe(false);
});

test("an observation can contain an ordinary companion but not mixed source revisions", () => {
  const companion: ModelObservation["files"][number] = {
    ...weights, file: "parts/head.gguf", content_id: { kind: "git-blob", digest: "d".repeat(40) },
  };
  expect(ModelObservationSchema.parse({ ...observation, files: [weights, companion] }).files).toEqual([weights, companion]);
  expect(ModelObservationSchema.safeParse({
    ...observation, files: [weights, { ...companion, revision: "e".repeat(40) }],
  }).success).toBe(false);
  expect(ModelObservationSchema.safeParse({ ...observation, files: [{ ...companion, file: weights.file }] }).success).toBe(false);
  expect(ModelObservationSchema.safeParse({
    ...observation, files: [weights, { ...companion, file: `${weights.file}/head.gguf` }],
  }).success).toBe(false);
});

test("the Digest reader accepts both Plan versions, but the observed version requires its model facts", () => {
  const date = "2026-12-01";
  const selection: DigestSelectedArticlesArtifact = {
    schema_version: DIGEST_SELECTED_ARTICLES_VERSION, run_id: `${date}-1`, attempt: 1, date,
    evaluated_at: `${date}T00:00:00Z`, producer_sha: "a".repeat(40),
    config_sha256: "f".repeat(64), rank_offset: 0, articles: [],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(selection));
  const legacy = {
    version: DIGEST_STAGE_EVIDENCE_VERSION, date, dispatch_count: 1,
    selection_sha256: createHash("sha256").update(bytes).digest("hex"),
    writer: {
      run_id: `${date}-1`, attempt: 1, pipeline_name: "digest", shard: 0, git_sha: "a".repeat(40),
      job: "plan-feed-ingestion", task_name: "plan-feed-ingestion", producer: "feed-ingest-plan.runner",
    },
    trace: { traceId: "a".repeat(32), spanId: "b".repeat(16), links: [] },
    controls: { shard_timeout_minutes: 30, faithfulness: false,
      llama_cpp_release: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: null } },
  } satisfies DigestSelectionEvidence;
  expect(readSealedDigestSelection(bytes, legacy)).toEqual({ seal: legacy, selection });
  expect(ObservedDigestSelectionEvidenceSchema.safeParse(legacy).success).toBe(false);
  const version = DIGEST_MODEL_OBSERVATION_SELECTION_VERSION;
  expect(DigestSelectionEvidenceSchema.safeParse({ ...legacy, version }).success).toBe(false);
  const current = {
    ...legacy, version, controls: { ...legacy.controls, model_observation: observation },
  } satisfies DigestSelectionEvidence;
  expect(readSealedDigestSelection(bytes, current)).toEqual({ seal: current, selection });
  expect(() => readSealedDigestSelection(bytes, { ...current, selection_sha256: "0".repeat(64) }))
    .toThrow("Selection bytes differ");
});

test("Council selection retains the distinction between no model and an unobserved one", () => {
  const date = "2026-12-01";
  const model = {
    models_file: observation.models_file, model_id: observation.model_id,
    preset_sha256: observation.preset_sha256, server_overrides: {},
  };
  const selection = {
    run_id: `${date}-1`, attempt: 1, git_sha: "a".repeat(40), anchor_date: date, window: [date], mode: "manual" as const,
  };
  const judge = { tenant: "judge", status: "active" as const, dates: [date], shards: 1 };
  const previous = {
    ...selection, version: COUNCIL_SELECTION_VERSION,
    judges: [{ ...judge, model: { ...model, weights_sha256: weights.content_id.digest } }],
  } satisfies CouncilSelection;
  expect(CouncilSelectionSchema.parse(previous)).toEqual(previous);
  const version = COUNCIL_OBSERVED_SELECTION_VERSION;
  for (const admitted of [null, { ...model, model_observation: null }, { ...model, model_observation: observation }]) {
    const current = { ...selection, version, judges: [{ ...judge, model: admitted }] } satisfies CouncilSelection;
    expect(CouncilSelectionSchema.parse(current)).toEqual(current);
  }
  expect(CouncilSelectionSchema.safeParse({
    ...selection, version, judges: [{ ...judge, model: { ...model, model_id: "different", model_observation: observation } }],
  }).success).toBe(false);
});
