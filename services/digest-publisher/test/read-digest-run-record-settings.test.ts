import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  LLAMA_SERVING_CONTRACT_VERSION, ModelObservationSchema,
} from "@idhazh/common-contracts/schemas/llama-serving";
import { RunManifestSchema, RUN_MANIFEST_VERSION } from "@idhazh/common-contracts/schemas/run-manifest";
import { serializeRunManifest } from "@idhazh/common-contracts/serialize-run-manifest";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { buildDigestRunRecord } from "../../../backend/digest-publication/src/build-digest-run-record";
import {
  AT, DATE, pipelineInputs, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { readDigestRunRecordSettings } from "../src/read-digest-run-record-settings";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("records verified companion identities while reading pinned settings from a retained source", async () => {
  const root = join(process.cwd(), `digest-run-config-${randomUUID()}`);
  await mkdir(root);
  const origin = join(root, "origin");
  const checkout = join(root, "checkout");
  const app = (preset: string, enabled: boolean, rate: number) =>
    JSON.stringify({ models_file: `models/${preset}.json`, observability: {
      evaluation_enabled: enabled, sample_rate: rate,
    } });
  const legacyCompanion = {
    repo: "fixture/old", file: "draft.gguf", revision: "a".repeat(40),
    sha256: "a".repeat(64), byte_count: 7, flag: "--model-draft",
  };
  const heldInputs = pipelineInputs();
  const repo = "fixture/model";
  const file = "model.gguf";
  const companions = [
    { repo, file: "tokenizer/chat_template.jinja" },
    { repo: "fixture/vision", file: "mmproj.gguf", flag: "--mmproj" },
  ];
  const presetText = JSON.stringify({
    version: LLAMA_SERVING_CONTRACT_VERSION,
    summarizer: { id: "model", arch: "fixture", repo, file, quantisation: "q4",
      companion_files: companions, server: { "--slot-prompt-similarity": 1 },
      sampling: { temperature: 0 }, request_timeout_minutes: 1 },
  }).replace('"--slot-prompt-similarity":1', '"--slot-prompt-similarity":1.0');
  const observation = ModelObservationSchema.parse({
    version: LLAMA_SERVING_CONTRACT_VERSION, model_id: "model", models_file: "models/current.json",
    preset_sha256: createHash("sha256").update(presetText).digest("hex"),
    files: [
      { repo, file, revision: "a".repeat(40), byte_count: 20,
        content_id: { kind: "sha256", digest: heldInputs.model_sha256 } },
      { repo, file: companions[0]!.file, revision: "a".repeat(40), byte_count: 5,
        content_id: { kind: "git-blob", digest: "b".repeat(40) } },
      { repo: companions[1]!.repo, file: companions[1]!.file, revision: "c".repeat(40), byte_count: 10,
        content_id: { kind: "sha256", digest: "d".repeat(64) } },
    ],
  });
  const sourceConfig = {
    "config/idhazh.json": app("source", false, 0.2),
    "config/judges/example/own-declaration.json": "{\"runs_model\":false}",
    "config/ledgers.json": "{}",
    "config/llm_council.json":
      "{\"judge_names\":[\"example\"],\"declaration_paths\":{\"example\":\"judges/example/own-declaration.json\"}}",
    "config/models/source.json": JSON.stringify({ version: "2026-09-23", summarizer: {
      id: "source-model", repo, file, quantisation: "q4", companion_files: [legacyCompanion],
    } }),
    "config/sources.json": "{}\n",
    "config/taxonomy.json": "{ }\n",
    "config/watchlist.json": "{}\n\n",
  };
  const article = selectedArticle(1);
  const admit = (revision: string, inputs: unknown = heldInputs) => admitDigestInput({
    source: { runId: "17", attempt: 1, revision },
    selection: { ...selection([article]), producer_sha: revision },
    dispatchCount: 1, accountingDate: DATE, completedShards: [shard(0, [
      ...workerPayloads(article), { name: "inputs.json", bytes: Buffer.from(JSON.stringify(inputs)) },
    ])],
  });
  try {
    git(root, "init", "-b", "main", origin);
    git(origin, "config", "user.name", "Test");
    git(origin, "config", "user.email", "test@example.test");
    git(origin, "config", "core.autocrlf", "false");
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(origin, "config", "uploadpack.allowReachableSHA1InWant", "true");
    for (const [path, bytes] of Object.entries(sourceConfig)) {
      const file = join(origin, ...path.split("/"));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
    git(origin, "add", "--", ...Object.keys(sourceConfig));
    git(origin, "commit", "-m", "Original digest settings");
    const source = git(origin, "rev-parse", "HEAD");
    git(origin, "rm", "--", "config/models/source.json");
    await mkdir(join(origin, "config", "models"), { recursive: true });
    await writeFile(join(origin, "config", "models", "current.json"), presetText);
    await writeFile(join(origin, "config", "idhazh.json"), app("current", true, 1));
    git(origin, "add", "--", "config/models/current.json", "config/idhazh.json");
    git(origin, "commit", "-m", "Change the active model and sampling");
    const execution = git(origin, "rev-parse", "HEAD");
    git(root, "clone", "--depth=1", pathToFileURL(origin).href, checkout);
    expect(git(checkout, "rev-parse", "--is-shallow-repository")).toBe("true");
    await writeFile(join(checkout, "config", "idhazh.json"), "{}");

    const input = { repository: checkout, control: { deadline: performance.now() + 120_000 },
      limits: { maxFiles: 20, maxFileBytes: 16_384, maxTotalBytes: 65_536 } };
    const original = await readDigestRunRecordSettings({ ...input, admission: admit(source) });
    expect(original).toMatchObject({
      revision: source, model: { id: "source-model", companion_files: [legacyCompanion] },
      modelConfigJson: sourceConfig["config/models/source.json"],
      evaluationEnabled: false, evaluationSampleRate: 0.2,
      configDigests: Object.entries(sourceConfig).map(([path, bytes]) => ({
        path, sha256: createHash("sha256").update(bytes).digest("hex"),
      })),
    });
    const admission = admit(execution, { ...heldInputs, model_observation: observation });
    const current = await readDigestRunRecordSettings({ ...input, admission });
    expect(current).toMatchObject({ revision: execution, evaluationEnabled: true, evaluationSampleRate: 1 });
    expect(current.configDigests.find(({ path }) => path === "config/models/current.json")).toEqual({
      path: "config/models/current.json", sha256: observation.preset_sha256,
    });
    const record = buildDigestRunRecord({
      admission, settings: current, runner: "test", completedAt: AT,
      inventory: { site_bytes: 0, site_files: 0 }, sameStoryFloorApplied: null,
    });
    const manifestJson = serializeRunManifest({ version: RUN_MANIFEST_VERSION, date: DATE, runs: [{
      ...record, run_id: admission.workers.runId, n: 1, status: "completed",
      items_planned: 1, items_succeeded: 1, items_failed: 0,
    }] }, { modelConfigJson: current.modelConfigJson });
    expect(manifestJson).toContain('"--slot-prompt-similarity": 1.0');
    const saved = RunManifestSchema.parse(JSON.parse(manifestJson)).runs[0]!;
    expect(saved.inputs?.model_observation).toEqual(observation);
    expect(saved.models[0]?.model_ref).toMatchObject({
      sha256: heldInputs.model_sha256, revision: observation.files[0].revision,
      byte_count: observation.files[0].byte_count,
      companion_files: [
        { ...observation.files[1], flag: null },
        { ...observation.files[2], flag: "--mmproj" },
      ],
    });
    await expect(readDigestRunRecordSettings({ ...input, admission: admit(execution) }))
      .rejects.toThrow("companions require a verified Work model observation");
    expect(() => admit(execution, { ...heldInputs, model_sha256: "f".repeat(64), model_observation: observation }))
      .toThrow("worker member inputs.json does not match its read contract");
    for (const altered of [
      { ...observation, preset_sha256: "f".repeat(64) },
      { ...observation, files: observation.files.slice(0, 1) },
      { ...observation, files: [observation.files[0], observation.files[2], observation.files[1]] },
    ]) {
      await expect(readDigestRunRecordSettings({
        ...input, admission: admit(execution, { ...heldInputs, model_observation: altered }),
      })).rejects.toThrow("differs from the selected preset or its ordered files");
    }
    expect(git(checkout, "rev-parse", "HEAD")).toBe(execution);
    expect(git(checkout, "for-each-ref", "refs/digest-publisher-fetch")).toBe("");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
