/** Stage one named Council draw and two private configurations; never discover corpus files. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CouncilReadyReceiptSchema, deriveUrlKey } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { z } from "zod";
import {
  ReasonMeasurementInputSchema, ReasonMeasurementSettingsSchema, REASON_MEASUREMENT_VERSION,
  type ReasonMeasurementSettings,
} from "./declare-judge-reason-measurement";
import { SimilarityCanariesSchema } from "./declare-similarity-canaries";
import { SimilarityJudgeSchema } from "./declare-similarity-settings";
import { resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { decodeUtf8, SimilarityAppSchema } from "./read-similarity-config";
import { readPairCsv } from "./read-prepared-pairs";
import { loadOfflineSimilarityRuntime } from "./capture-similarity-evaluation";

export const REASON_MEASUREMENT_SETTINGS = "config/judges/content-similarity-reason-measurement.json";
const CANARIES = "judges/content-similarity-canaries.json";
const JUDGE = "judges/content-similarity-judge.json";
const ClusterPointer = z.object({
  recipe_file: z.string().regex(/^config\/cluster-stories\/presets\/[a-z0-9-]+\.json$/),
});
const SnapshotDay = z.object({
  date: z.iso.date(),
  items: z.array(z.object({ source_url: z.string().min(1), summary: z.string().min(1) })),
});
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const json = (bytes: Uint8Array): unknown => JSON.parse(decodeUtf8(bytes));
const formatted = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
async function save(root: string, name: string, bytes: string | Uint8Array) {
  const path = resolvePrivateEvaluationOutput(root, name);
  await mkdir(dirname(path), { recursive: true });
  await writeAtomically(path, typeof bytes === "string" ? Buffer.from(bytes) : bytes);
}
function historical(repoRoot: string, commit: string, path: string): Buffer {
  return execFileSync("git", ["show", `${commit}:${path}`], {
    cwd: repoRoot, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
}
export async function readReasonMeasurementSettings(repoRoot: string): Promise<ReasonMeasurementSettings> {
  return ReasonMeasurementSettingsSchema.parse(json(await readFile(join(repoRoot, REASON_MEASUREMENT_SETTINGS))));
}
function repositoryName(repoRoot: string): string {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: repoRoot, encoding: "utf8" }).trim();
  const path = remote.includes("://") ? new URL(remote).pathname : remote.slice(remote.indexOf(":") + 1);
  const parts = path.replace(/\.git$/, "").split("/").filter(Boolean);
  if (parts.length !== 2) throw new Error("Cannot identify the source repository from origin");
  return parts.join("/");
}

export async function stageReasonConfigs(repoRoot: string, outputRoot: string) {
  const configRoot = join(resolve(repoRoot), "config");
  const read = (path: string) => readFile(join(configRoot, path));
  const [appBytes, judgeBytes, canaryBytes, clusterBytes] = await Promise.all([
    read("idhazh.json"), read(JUDGE), read(CANARIES), read("cluster-stories/settings.json"),
  ]);
  const appRaw = z.object({ models_file: z.string() }).passthrough().parse(json(appBytes));
  const app = SimilarityAppSchema.parse(appRaw);
  const judge = SimilarityJudgeSchema.parse(json(judgeBytes));
  SimilarityCanariesSchema.parse(json(canaryBytes));
  const cluster = ClusterPointer.parse(json(clusterBytes));
  const recipe = cluster.recipe_file.slice("config/".length);
  // The shared Python launcher/proof uses config.load(), whose inventory is
  // explicit. Copy those names, plus the Council's named judge declarations.
  const supportNames = [
    "ledgers.json", "sources.json", "taxonomy.json", "watchlist.json",
    "llm_council.json", "appearance.json",
  ];
  const council = z.object({ judge_names: z.array(z.string().regex(/^[a-z0-9-]+$/)) })
    .parse(json(await read("llm_council.json")));
  supportNames.push(...council.judge_names.filter(name => `judges/${name}.json` !== JUDGE)
    .map(name => `judges/${name}.json`));
  const support = await Promise.all(supportNames.map(async name => [name, await read(name)] as const));
  const [modelBytes, promptBytes, recipeBytes] = await Promise.all([
    read(judge.models_file), read(app.prompt_files.compare_articles), read(recipe),
  ]);
  GuardrailsModelFileSchema.parse(json(modelBytes));
  const model = z.object({
    summarizer: z.object({ server: z.record(z.string(), z.unknown()) }).passthrough(),
  }).passthrough().parse(json(modelBytes));
  // Replace aliases as well as canonical flags, matching the offline runtime's overlay.
  const aliases: Record<string, readonly string[]> = {
    "--ctx-size": ["--ctx-size", "-c"], "-c": ["--ctx-size", "-c"],
    "--cache-ram": ["--cache-ram", "-cram"], "-cram": ["--cache-ram", "-cram"],
  };
  for (const [flag, value] of Object.entries(judge.server_overrides)) {
    const replaced = aliases[flag];
    if (!replaced) throw new Error(`Unsupported judge server override: ${flag}`);
    for (const alias of replaced) delete model.summarizer.server[alias];
    model.summarizer.server[flag] = value;
  }
  GuardrailsModelFileSchema.parse(model);
  // This is the only destination: retain the committed, validated loopback origin unchanged.
  appRaw.models_file = judge.models_file;
  for (const enabled of [false, true]) {
    const root = resolvePrivateEvaluationOutput(outputRoot, enabled ? "on-config" : "off-config");
    const stagedJudge = { ...z.record(z.string(), z.unknown()).parse(json(judgeBytes)),
      explanation: { ...judge.explanation, enabled } };
    SimilarityJudgeSchema.parse(stagedJudge);
    for (const [name, bytes] of [
      ["idhazh.json", formatted(appRaw)], [JUDGE, formatted(stagedJudge)], [CANARIES, canaryBytes],
      [judge.models_file, formatted(model)], [app.prompt_files.compare_articles, promptBytes],
      ["cluster-stories/settings.json", clusterBytes], [recipe, recipeBytes],
      ...support,
    ] as const) await save(root, name, bytes);
    await loadOfflineSimilarityRuntime(root);
  }
}

export async function stageReasonSource(repoRoot: string, artifactRoot: string, outputRoot: string) {
  const settings = await readReasonMeasurementSettings(repoRoot);
  const { run_identity, receipt_member, ...source } = settings.source;
  const readSnapshot = (path: string) => historical(repoRoot, source.snapshot_commit, path);
  const receiptBytes = await readFile(join(artifactRoot, receipt_member));
  const receipt = CouncilReadyReceiptSchema.parse(json(receiptBytes));
  if (receipt.run_id !== run_identity || receipt.attempt !== source.run_attempt
    || receipt.git_sha !== source.snapshot_commit || receipt.date !== source.digest_date
    || receipt.judge_id !== "content-similarity-judge" || receipt.state !== "ready") {
    throw new Error("Source receipt does not identify the selected ready attempt");
  }
  const drawBytes = await readFile(join(artifactRoot, source.draw_member));
  const drawRel = source.draw_member.slice(`runs/${run_identity}/${source.run_attempt}/`.length);
  const proof = receipt.files.find(file => file.path === drawRel);
  if (!proof || proof.size_bytes !== drawBytes.byteLength || proof.sha256 !== hash(drawBytes)) {
    throw new Error("Selected draw bytes differ from the attempt's receipt");
  }
  const rows = readPairCsv(drawBytes);
  if (!rows.length || new Set(rows.map(row => row.pair_key)).size !== rows.length
    || rows.some(row => row.date !== receipt.date || row.run_id !== receipt.run_id
      || row.verdict !== "" || row.verdict_swapped !== "")) {
    throw new Error("Source must be a nonempty, unique, pre-verdict draw from the selected attempt");
  }
  const selected = rows.map(row => ({ row, rank: hash(row.pair_key) }))
    .sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.row.pair_key.localeCompare(b.row.pair_key))
    .slice(0, settings.sample_limit).map(entry => entry.row);
  // Read only the historical recipe's named window. Missing historical days are recorded, not replaced.
  const pointer = ClusterPointer.parse(json(readSnapshot("config/cluster-stories/settings.json")));
  const recipe = z.object({ window_hours: z.number().finite().nonnegative() })
    .parse(json(readSnapshot(pointer.recipe_file)));
  const configurationDigests: { path: string; sha256: string }[] = [];
  for (const path of [
    "config/cluster-stories/settings.json", pointer.recipe_file,
    "config/llm_council.json", "config/llm_council_job_timeouts.json",
  ]) {
    const bytes = readSnapshot(path);
    configurationDigests.push({ path, sha256: hash(bytes) });
    await save(outputRoot, `snapshots/${path}`, bytes);
  }
  const summaryDigests: { path: string; sha256: string }[] = [];
  const summaries = new Map<string, string>();
  const sources: string[] = [];
  for (let offset = Math.ceil(recipe.window_hours / 24); offset >= 0; offset--) {
    const day = new Date(`${source.digest_date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - offset);
    const date = day.toISOString().slice(0, 10);
    const path = `frontend/public/digest/${date.replaceAll("-", "/")}/digest.json`;
    const exists = Bun.spawnSync(["git", "cat-file", "-e", `${source.snapshot_commit}:${path}`], { cwd: repoRoot });
    if (exists.exitCode !== 0) {
      sources.push(`- ${path}: absent from historical snapshot`);
      continue;
    }
    const bytes = readSnapshot(path);
    const snapshot = SnapshotDay.parse(json(bytes));
    if (snapshot.date !== date) throw new Error("Historical digest date differs from its named slot");
    for (const item of snapshot.items) summaries.set(deriveUrlKey(item.source_url), item.summary);
    await save(outputRoot, `snapshots/${date}.digest.json`, bytes);
    summaryDigests.push({ path, sha256: hash(bytes) });
    sources.push(`- ${path}: sha256 ${hash(bytes)}`);
  }
  const canaryBytes = await readFile(join(repoRoot, "config", CANARIES));
  const canaries = SimilarityCanariesSchema.parse(json(canaryBytes));
  const input = ReasonMeasurementInputSchema.parse({
    version: REASON_MEASUREMENT_VERSION,
    changelog: [{ version: REASON_MEASUREMENT_VERSION, change: "Declare summary-only reason measurement cases and source provenance." }],
    source: { ...source, repository: repositoryName(repoRoot), draw_sha256: hash(drawBytes),
      summaries_member: null, summaries_sha256: summaryDigests, canary_sha256: hash(canaryBytes),
      configuration_sha256: configurationDigests,
      selection: { algorithm: "sha256-id-ascending", limit: settings.sample_limit } },
    cases: [
      ...canaries.pairs.map(pair => ({ id: pair.id, cohort: "canary", expected: pair.expected,
        left_summary: pair.left.summary, right_summary: pair.right.summary })),
      ...selected.map(row => {
        const left = summaries.get(row.left_url_key), right = summaries.get(row.right_url_key);
        if (!left || !right) throw new Error(`Historical summaries unavailable for selected pair ${row.pair_key}; refusing substitution`);
        return { id: row.pair_key, cohort: "drawn", expected: null, left_summary: left, right_summary: right };
      }),
    ],
  });
  await save(outputRoot, "input.json", formatted(input));
  await save(outputRoot, "source-draw.csv", drawBytes);
  await save(outputRoot, "source-receipt.json", receiptBytes);
  await save(outputRoot, "source.md", [
    "# Measurement source", "",
    `- Repository: ${input.source.repository}`,
    `- Run: ${source.run_id}; attempt: ${source.run_attempt}; digest: ${source.digest_date}`,
    `- Artifact: ${source.artifact_id} (${source.artifact_name})`,
    `- Draw member: ${source.draw_member}; sha256 ${hash(drawBytes)}`,
    "- The selected artifact contains no summary snapshot. No current digest or source URL was read.",
    `- Historical git snapshot fallback: ${source.snapshot_commit}`,
    `- Canary declaration: config/${CANARIES}; sha256 ${hash(canaryBytes)}`,
    `- Selection: first ${settings.sample_limit} pair ids in ascending sha256(id) order, before verdicts; ${selected.length} selected.`,
    "- readings.jsonl is inseparable from input.json; its version and changelog govern every reading row.",
    "- Historical attempt recipe and Council budget configuration (not the current measurement budget):",
    ...configurationDigests.map(entry => `- ${entry.path}: sha256 ${entry.sha256}`),
    ...sources, "",
  ].join("\n"));
  return input;
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      "repo-root": { type: "string" }, "artifact-root": { type: "string" }, "output-root": { type: "string" },
    } });
    if (!values["repo-root"] || !values["output-root"] || positionals.length !== 1) {
      throw new Error("Use configs|source --repo-root PATH --output-root PATH [--artifact-root PATH]");
    }
    const repoRoot = resolve(values["repo-root"]), outputRoot = resolve(values["output-root"]);
    if (positionals[0] === "configs") await stageReasonConfigs(repoRoot, outputRoot);
    else if (positionals[0] === "source" && values["artifact-root"]) {
      await stageReasonSource(repoRoot, resolve(values["artifact-root"]), outputRoot);
    } else throw new Error("source requires --artifact-root; command must be configs or source");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
