/** Does the TypeScript summary-eval workflow execute prepare, generate, evaluate, and report with sibling isolation? */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LLAMA_SERVING_CONTRACT_VERSION, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { publishEvaluationReport } from "../src/collect-evaluation-results";
import {
  GenerationReceiptSchema,
  PhaseEvidenceSchema,
  PipelineEvidenceSchema,
  PreparedRunSchema,
} from "../src/contracts/summary-eval-artifacts.schema";
import { prepareEvaluationAssets } from "../src/prepare-evaluation-run";
import type { PrepareAssetHooks } from "../src/prepare-evaluation-run";
import { renderSavedScoresReport } from "../src/render-saved-scores";
import { collectWorkflowPhase } from "../src/run-workflow-phase";
import { createLoopbackFaithfulnessSupervisor, getFreeLoopbackPort } from "./loopback-evaluators-fixture";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const LLAMA_CHILD = fileURLToPath(new URL("./serve-recorded-llama-child.ts", import.meta.url));
const MACHINE_CHILD = fileURLToPath(new URL("./serve-recorded-machine-child.ts", import.meta.url));
const UNIEVAL_CHILD = fileURLToPath(new URL("./serve-recorded-unieval-child.ts", import.meta.url));
const onLinux = test.skipIf(process.platform !== "linux");
const hash = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const shellWord = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

async function createIsolatedWorkspace() {
  const root = mkdtempSync(join(tmpdir(), "summary-eval-e2e-"));
  const llamaPort = await getFreeLoopbackPort();
  const unievalPort = await getFreeLoopbackPort();
  const servingPort = await getFreeLoopbackPort();
  const committed = await readServingPreset({ configRoot: join(REPO_ROOT, "config") });

  mkdirSync(join(root, "config", "summary-evals", "unieval-evaluator"), { recursive: true });
  mkdirSync(join(root, "config", "models"), { recursive: true });
  mkdirSync(join(root, "config", "prompts"), { recursive: true });

  for (const file of [
    "hono-server.json",
    "llama-serving.json",
    "host-fingerprints.json",
    "host-probes.json",
    "ledgers.json",
    committed.models_file,
    "prompts/generate-evaluation-summary.txt",
    "prompts/evaluate-fluency.txt",
    "prompts/evaluate-coherence.txt",
    "prompts/evaluate-consistency.txt",
    "prompts/evaluate-relevance.txt",
    "summary-evals/workflow.json",
    "summary-evals/faithfulness-scorer.json",
    "summary-evals/unieval-evaluator/settings.json",
  ]) {
    cpSync(join(REPO_ROOT, "config", file), join(root, "config", file));
  }

  const appCfg = JSON.parse(readFileSync(join(REPO_ROOT, "config", "idhazh.json"), "utf8")) as {
    model_server: { base_url: string };
  };
  appCfg.model_server.base_url = `http://127.0.0.1:${llamaPort}`;
  writeFileSync(join(root, "config", "idhazh.json"), JSON.stringify(appCfg, null, 2), "utf8");
  const listenerPath = join(root, "config", "hono-server.json");
  const listenerMap = JSON.parse(readFileSync(listenerPath, "utf8"));
  listenerMap.listeners["llama-serving"].port = servingPort;
  writeFileSync(listenerPath, JSON.stringify(listenerMap), "utf8");

  writeFileSync(
    join(root, "config", "summary-evals", "api.json"),
    JSON.stringify(
      {
        version: "2026-12-17",
        listeners: {
          unieval: {
            host: "127.0.0.1",
            port: unievalPort,
            max_body_bytes: 1_048_576,
            body_read_timeout_ms: 5_000,
          },
        },
        logging: { level: "INFO", max_event_bytes: 4_096 },
        propagate_trace_context: true,
        log_directory: "services/summary_evaluator/var/server-logs",
        shutdown_timeout_ms: 15_000,
      },
      null,
      2,
    ),
    "utf8",
  );

  const inputs = JSON.parse(
    readFileSync(join(REPO_ROOT, "tests", "fixtures", "hhem-evaluator", "model-inputs.json"), "utf8"),
  ) as { cases: { id: string; source_text: string; summary_text: string }[] };
  const supported = inputs.cases.find(c => c.id === "supported")!;

  const eventPath = join(root, "event.json");
  writeFileSync(
    eventPath,
    JSON.stringify({
      inputs: {
        source_text: `${supported.source_text} <script>alert(1)</script> | pipe`,
        reference_summary_text: "Independent reference summary.",
        evaluate_relevance: true,
        consistency_source_mode: "full_source_prompt",
        models_file: "",
      },
    }),
    "utf8",
  );

  const githubOutputPath = join(root, "github-output.txt");
  const stepSummaryPath = join(root, "step-summary.md");
  const env: Record<string, string> = {
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_RUN_ID: "987654321",
    GITHUB_RUN_ATTEMPT: "1",
    GITHUB_SHA: "a".repeat(40),
    GITHUB_TOKEN: "test-ephemeral-token",
    GITHUB_SERVER_URL: "https://github.example.test",
    GITHUB_REPOSITORY: "example/repo",
    GITHUB_OUTPUT: githubOutputPath,
    GITHUB_STEP_SUMMARY: stepSummaryPath,
  };

  const selected = await readServingPreset({ configRoot: join(root, "config") });
  const runtime = join(root, "recorded-runtime");
  const scratch = join(root, "backend", "var", "summary-eval-tests", "scratch");
  const asset = "llama-b1-bin-ubuntu-x64.tar.gz";
  const archive = join(scratch, asset);
  const weightDir = join(root, "backend", "models");
  mkdirSync(runtime);
  mkdirSync(scratch, { recursive: true });
  mkdirSync(weightDir, { recursive: true });
  const files = selected.files.map((assetSource, index) => {
    const weights = Buffer.from(`Recorded native child asset ${index}.`);
    const target = join(weightDir, ...assetSource.file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, weights);
    return {
      ...assetSource, revision: "a".repeat(40),
      byte_count: weights.length, content_id: { kind: "sha256", digest: hash(weights) },
    };
  });
  writeFileSync(join(runtime, "reply.txt"), supported.summary_text, "utf8");
  writeFileSync(join(runtime, "llama-server"), `#!/bin/bash
set -euo pipefail
if [[ "\${1:-}" == --help ]]; then
  printf '%s\\n' '-m, --model' '--alias' '--host' '--port' '--no-context-shift'
  exit 0
fi
while (($#)); do
  case "$1" in
    --port) port="$2"; shift ;;
    --model) weights="$2"; shift ;;
    --alias) alias="$2"; shift ;;
  esac
  shift
done
exec ${shellWord(process.execPath)} run --no-install ${shellWord(LLAMA_CHILD)} "$port" "$weights" "$alias" "\${0%/*}/reply.txt"
`, { mode: 0o700 });
  const packed = Bun.spawnSync(["tar", "-czf", archive, "-C", root, "recorded-runtime"]);
  if (packed.exitCode !== 0) throw new Error("Could not pack the recorded native child");
  const release = { build: "b1", asset, sha256: hash(readFileSync(archive)) };
  const observeLlama: NonNullable<PrepareAssetHooks["observeLlama"]> = async preset => ({
    release,
    observation: ModelObservationSchema.parse({
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: preset.models_file,
      preset_sha256: preset.preset_sha256, model_id: preset.entry.id, files,
    }),
  });
  return { root, unievalPort, supported, env, githubOutputPath, stepSummaryPath, observeLlama };
}

describe("end-to-end summary-eval workflow phases and reporting", () => {
  onLinux("completes prepare, generate, evaluate, and report with escaped Markdown and verified receipts", async () => {
    const ws = await createIsolatedWorkspace();
    try {
      const prepared = await prepareEvaluationAssets({
        root: ws.root,
        artifactOutputPath: ws.githubOutputPath,
        env: ws.env,
        hooks: { observeLlama: ws.observeLlama },
      });
      expect(prepared.status).toBe("complete");
      expect(readFileSync(ws.githubOutputPath, "utf8")).toContain("output_directory=backend/var/summary-eval-tests");

      const genPhase = await collectWorkflowPhase({
        root: ws.root,
        phase: "generation",
        env: ws.env,
        overrides: {
          machineCommand: {
            executable: process.execPath,
            args: ["run", "--no-install", MACHINE_CHILD],
          },
        },
      });
      expect(genPhase.status).toBe("complete");
      expect(genPhase.shutdown.llama_stopped).toBe(true);
      expect(genPhase.shutdown.host_stopped).toBe(true);
      expect(genPhase.machine?.samples.map(sample => sample.phase)).toEqual(["poll", "closing"]);

      const evalPhase = await collectWorkflowPhase({
        root: ws.root,
        phase: "evaluation",
        env: ws.env,
        overrides: {
          prepareFaithfulness: async () => {},
          prepareUnieval: async () => {},
          faithfulnessSupervisor: createLoopbackFaithfulnessSupervisor(REPO_ROOT, "ok"),
          unievalCommand: {
            executable: process.execPath,
            args: [
              "run",
              "--no-install",
              UNIEVAL_CHILD,
              REPO_ROOT,
              String(ws.unievalPort),
              "ok",
              "backend/var/summary-eval-tests/logs",
            ],
          },
          machineCommand: {
            executable: process.execPath,
            args: ["run", "--no-install", MACHINE_CHILD],
          },
        },
      });
      expect(evalPhase.status).toBe("complete");
      expect(evalPhase.evaluation?.status).toBe("complete");
      expect(evalPhase.unieval?.status).toBe("complete");
      expect(evalPhase.unieval?.scores.relevance).toBe(0.86);

      const reportOutcome = publishEvaluationReport(ws.root, ws.env);
      expect(reportOutcome.status).toBe("complete");

      const outDir = join(ws.root, "backend", "var", "summary-eval-tests");
      expect(() => PreparedRunSchema.parse(JSON.parse(readFileSync(join(outDir, "run.json"), "utf8")))).not.toThrow();
      expect(() => GenerationReceiptSchema.parse(JSON.parse(readFileSync(join(outDir, "generation.json"), "utf8")))).not.toThrow();
      expect(() => PhaseEvidenceSchema.parse(JSON.parse(readFileSync(join(outDir, "evaluation.json"), "utf8")))).not.toThrow();
      const combined = PipelineEvidenceSchema.parse(JSON.parse(readFileSync(join(outDir, "results.json"), "utf8")));
      expect(combined.status).toBe("complete");

      const markdown = readFileSync(ws.stepSummaryPath, "utf8");
      expect(markdown).toContain("**Result:** complete");
      expect(markdown).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(markdown).toContain("ONNX Runtime");
      expect(markdown).toContain("faithfulness-scorer API");
      expect(markdown).toContain("unieval API");
    } finally {
      rmSync(ws.root, { recursive: true, force: true });
    }
  }, 30_000);

  onLinux("preserves sibling faithfulness score as partial when UniEval fails", async () => {
    const ws = await createIsolatedWorkspace();
    try {
      await prepareEvaluationAssets({
        root: ws.root,
        env: ws.env,
        hooks: { observeLlama: ws.observeLlama },
      });
      await collectWorkflowPhase({
        root: ws.root,
        phase: "generation",
        env: ws.env,
        overrides: {
          machineCommand: {
            executable: process.execPath,
            args: ["run", "--no-install", MACHINE_CHILD],
          },
        },
      });

      const evalPhase = await collectWorkflowPhase({
        root: ws.root,
        phase: "evaluation",
        env: ws.env,
        overrides: {
          prepareFaithfulness: async () => {},
          prepareUnieval: async () => {},
          faithfulnessSupervisor: createLoopbackFaithfulnessSupervisor(REPO_ROOT, "ok"),
          unievalCommand: {
            executable: process.execPath,
            args: ["run", "--no-install", UNIEVAL_CHILD, REPO_ROOT, String(ws.unievalPort), "fail-evaluate"],
          },
          machineCommand: {
            executable: process.execPath,
            args: ["run", "--no-install", MACHINE_CHILD],
          },
        },
      });
      expect(evalPhase.status).toBe("partial");
      expect(evalPhase.evaluation?.status).toBe("complete");
      expect(evalPhase.evaluation?.hhem).not.toBeNull();
      expect(evalPhase.unieval?.status).toBe("failed");

      const published = publishEvaluationReport(ws.root, ws.env);
      expect(published.status).toBe("partial");
      const report = readFileSync(ws.stepSummaryPath, "utf8");
      expect(report).toContain("MODEL_SCORING_FAILED");
      expect(report).toContain("<code>The scoring model could not finish the window.</code>");
      const savedReport = renderSavedScoresReport([{
        key: "recorded",
        outcomes: { faithfulness: evalPhase.evaluation, unieval: evalPhase.unieval },
        errors: evalPhase.errors,
      }], []);
      expect(savedReport).toContain("Fluency | Not available | Failed");
      expect(savedReport).toContain("Coherence | Not available | No result");
      expect(savedReport).toContain("`MODEL_SCORING_FAILED` (HTTP 500)");
    } finally {
      rmSync(ws.root, { recursive: true, force: true });
    }
  }, 30_000);
});
