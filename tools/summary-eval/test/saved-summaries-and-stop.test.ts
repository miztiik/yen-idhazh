/** Do saved-summary export, concurrent saved scoring, and PID shutdown verification hold their contracts? */
import { describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createChildContext, createCloudEvent, createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { SummaryWorkflowDataSchema } from "../../summary-generator-caller/contracts/summary-workflow.schema";
import { loadFaithfulnessCallerSettings } from "../src/contracts/faithfulness-wire.schema";
import { loadWorkflowSettings } from "../src/contracts/workflow-settings.schema";
import { exportSavedSummaries } from "../src/export-saved-summaries";
import { runScoreSavedEvaluation } from "../src/score-saved-summaries";
import { stopGenerationProcesses } from "../src/stop-generation-processes";
import { withSupervisedFaithfulnessScorer } from "../src/supervise-faithfulness-api";
import { createLoopbackFaithfulnessSupervisor, getFreeLoopbackPort } from "./loopback-evaluators-fixture";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const UNIEVAL_CHILD = fileURLToPath(new URL("./serve-recorded-unieval-child.ts", import.meta.url));
const PIPELINE_FIXTURE = fileURLToPath(
  new URL("../../../tests/fixtures/typescript-metadata/workflow-output-event.json", import.meta.url),
);

describe("exportSavedSummaries and runScoreSavedEvaluation", () => {
  test("exports pipeline and summary-api events and scores them across both supervised APIs", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "summary-eval-saved-"));
    const unievalPort = await getFreeLoopbackPort();
    try {
      mkdirSync(join(scratch, "config", "summary-evals", "unieval-evaluator"), { recursive: true });
      mkdirSync(join(scratch, "config", "prompts"), { recursive: true });
      for (const file of [
        "prompts/generate-evaluation-summary.txt",
        "prompts/evaluate-fluency.txt",
        "prompts/evaluate-coherence.txt",
        "prompts/evaluate-consistency.txt",
        "prompts/evaluate-relevance.txt",
        "summary-evals/workflow.json",
        "summary-evals/faithfulness-scorer.json",
        "summary-evals/unieval-evaluator/settings.json",
      ]) {
        cpSync(join(REPO_ROOT, "config", file), join(scratch, "config", file));
      }
      writeFileSync(
        join(scratch, "config", "summary-evals", "api.json"),
        JSON.stringify({
          version: "2026-12-17",
          listeners: {
            unieval: { host: "127.0.0.1", port: unievalPort, max_body_bytes: 1_048_576, body_read_timeout_ms: 5_000 },
          },
          logging: { level: "INFO", max_event_bytes: 4_096 },
          propagate_trace_context: true,
          log_directory: "services/summary_evaluator/var/server-logs",
          shutdown_timeout_ms: 15_000,
        }),
        "utf8",
      );

      // 1. Export from pipeline fixture
      const pipelineRequestsPath = join(scratch, "pipeline-requests.jsonl");
      const exportedPipelineCount = await exportSavedSummaries("pipeline", PIPELINE_FIXTURE, pipelineRequestsPath);
      expect(exportedPipelineCount).toBe(1);

      // 2. Export from summary-api event
      const callerCtx = createRootContext();
      const apiCtx = createChildContext(callerCtx);
      const sourceText = "The town library opened a reading room on Monday. It has twelve desks.";
      const summaryText = "The library opened a reading room with twelve desks.";
      const summaryEvent = createCloudEvent({
        source: "/workflows/summary-generator-tests",
        type: "SUMMARY_API_COMPLETED",
        context: callerCtx,
        parseData: value => SummaryWorkflowDataSchema.parse(value),
        data: {
          version: "2026-11-07",
          model_name: "ornith-1-5-9b-q4-k-m",
          request: { input_text: sourceText },
          result: {
            success: true,
            prompt_source: "default",
            prompt_sha256: "b".repeat(64),
            data: { headline: "Library reading room", executive_summary: summaryText, key_points: [] },
            usage: { prompt_tokens: null, completion_tokens: null },
          },
          source_audit: {
            sourceType: "INPUT_TEXT",
            sourceIdentifier: "provided text",
            sourceTitle: "Library",
            extractedWordCount: 13,
            extractedCharCount: sourceText.length,
            extractedText: sourceText,
          },
          input_sha256: createHash("sha256").update(sourceText, "utf8").digest("hex"),
          api_traceparent: writeTraceContext(apiCtx).traceparent,
          duration_ms: 120,
          classifications: "not_collected",
          machine_readings: "not_collected",
        },
      });
      const summaryEventPath = join(scratch, "summary-event.json");
      const summaryRequestsPath = join(scratch, "summary-requests.jsonl");
      writeFileSync(summaryEventPath, JSON.stringify(summaryEvent), "utf8");
      const exportedApiCount = await exportSavedSummaries("summary-api", summaryEventPath, summaryRequestsPath);
      expect(exportedApiCount).toBe(1);
      writeFileSync(summaryEventPath, JSON.stringify({
        ...summaryEvent,
        data: { ...summaryEvent.data, result: { ...summaryEvent.data.result, usage: undefined } },
      }), "utf8");
      await expect(exportSavedSummaries("summary-api", summaryEventPath, summaryRequestsPath))
        .rejects.toThrow("INVALID_SAVED_INFERENCE_RESULT");

      // 3. Score the exported request
      const ghOutput = join(scratch, "gh-output.txt");
      const stepSummary = join(scratch, "step-summary.md");
      const workflowSettings = loadWorkflowSettings(scratch);
      const result = await runScoreSavedEvaluation({
        root: scratch,
        requestsPath: summaryRequestsPath,
        workflowSettings,
        env: {
          GITHUB_OUTPUT: ghOutput,
          GITHUB_STEP_SUMMARY: stepSummary,
          GITHUB_RUN_ID: "424242",
          GITHUB_RUN_ATTEMPT: "1",
          GITHUB_SHA: "c".repeat(40),
        },
        prepareFaithfulness: async () => {},
        prepareUnieval: async () => {},
        faithfulnessSupervisorOverride: createLoopbackFaithfulnessSupervisor(REPO_ROOT, "ok"),
        unievalCommandOverride: {
          executable: process.execPath,
          args: ["run", "--no-install", UNIEVAL_CHILD, REPO_ROOT, String(unievalPort), "ok"],
        },
      });
      expect(result.ok).toBe(true);
      expect(result.errors).toEqual([]);
      expect(readFileSync(ghOutput, "utf8")).toContain("output_directory=backend/var/summary-eval-tests/saved-summaries");
      const summaryMd = readFileSync(stepSummary, "utf8");
      expect(summaryMd).toContain("#### Item 1");
      expect(summaryMd).toContain("Table B1 - HHEM");
      expect(summaryMd).toContain("Table C1 - UniEval");
      expect(summaryMd).toContain("Skipped: disabled");
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30_000);

  test("rejects a valid score from the owned scorer when it names another request correlation", async () => {
    const root = mkdtempSync(join(tmpdir(), "summary-eval-correlation-"));
    try {
      const { evidence } = await withSupervisedFaithfulnessScorer({
        root,
        logDirectoryRelative: "logs",
        run: { run_id: "correlation", attempt: 1, started_at: new Date().toISOString(), git_sha: "a".repeat(40) },
        phaseOperation: createRootContext(),
        callerSettings: loadFaithfulnessCallerSettings(REPO_ROOT),
        workflowSettings: loadWorkflowSettings(REPO_ROOT),
        superviseOverride: createLoopbackFaithfulnessSupervisor(REPO_ROOT, "wrong-correlation"),
        async evaluate(score) {
          await expect(score({
            source_text: "The reading room opened Monday.",
            summary_text: "The room opened Monday.",
            request_id: randomUUID(),
            correlation_id: randomUUID(),
            hhem_full: false,
          })).rejects.toMatchObject({ error: { code: "RECEIPT_INVALID" } });
        },
      });
      expect(evidence.errors).toEqual([]);
      expect(evidence.outcome.shutdown).toBe("stopped");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("stopGenerationProcesses", () => {
  test.skipIf(process.platform !== "linux")("confirms real graceful and forced Linux exits before deleting their PID files", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "summary-eval-stop-"));
    const start = (termHandler: string) => Bun.spawn([
      process.execPath, "-e", `process.on("SIGTERM", ${termHandler}); setInterval(() => {}, 1000); console.log("ready")`,
    ], { stdout: "pipe" });
    const graceful = start("() => process.exit(0)");
    const stubborn = start("() => {}");
    try {
      for (const child of [graceful, stubborn]) {
        const reader = child.stdout.getReader();
        try {
          expect(new TextDecoder().decode((await reader.read()).value)).toBe("ready\n");
        } finally {
          reader.releaseLock();
        }
      }
      const settings = { ...loadWorkflowSettings(REPO_ROOT), native_shutdown_timeout_ms: 100, native_forced_stop_ms: 5_000 };
      const pid1 = join(scratch, "graceful.pid");
      const pid2 = join(scratch, "stubborn.pid");
      writeFileSync(pid1, `${graceful.pid}\n`, "utf8");
      writeFileSync(pid2, `${stubborn.pid}\n`, "utf8");
      expect(await stopGenerationProcesses(scratch, ["graceful.pid", "stubborn.pid"], settings)).toEqual([]);
      expect(await graceful.exited).toBe(0);
      await stubborn.exited;
      expect(stubborn.signalCode).toBe("SIGKILL");
      expect(existsSync(pid1)).toBe(false);
      expect(existsSync(pid2)).toBe(false);
      writeFileSync(join(scratch, "init.pid"), "1\n", "utf8");
      expect((await stopGenerationProcesses(scratch, ["init.pid"], settings)).map(error => error.code))
        .toEqual(["SERVICE_STOP_FAILED"]);
      expect(existsSync(join(scratch, "init.pid"))).toBe(true);
    } finally {
      for (const child of [graceful, stubborn]) {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await child.exited;
      }
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30_000);
});
