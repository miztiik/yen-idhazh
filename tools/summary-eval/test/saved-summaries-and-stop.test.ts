/** Do saved-summary export, concurrent saved scoring, and PID shutdown verification hold their contracts? */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createChildContext, createCloudEvent, createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import {
  exportSavedSummaries,
  loadWorkflowSettings,
  runScoreSavedEvaluation,
  stopGenerationProcesses,
} from "../src/index";
import type { ProcessTerminator } from "../src/index";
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
        parseData: value => value,
        data: {
          version: "2026-11-07",
          model_name: "ornith-1-5-9b-q4-k-m",
          request: { input_text: sourceText },
          result: {
            prompt_source: "default",
            prompt_sha256: "b".repeat(64),
            data: { executive_summary: summaryText },
          },
          source_audit: {},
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
  });
});

describe("stopGenerationProcesses", () => {
  test("confirms graceful SIGTERM exit, escalates to SIGKILL when needed, and rejects unsafe PIDs", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "summary-eval-stop-"));
    try {
      const settings = { ...loadWorkflowSettings(REPO_ROOT), native_shutdown_timeout_ms: 80, native_forced_stop_ms: 80, poll_interval_ms: 10 };
      const pid1 = join(scratch, "graceful.pid");
      const pid2 = join(scratch, "stubborn.pid");
      const pidDead = join(scratch, "dead.pid");
      writeFileSync(pid1, "4001\n", "utf8");
      writeFileSync(pid2, "4002\n", "utf8");
      writeFileSync(pidDead, "4003\n", "utf8");

      const aliveSet = new Set<number>([4001, 4002]);
      const signalsSent: string[] = [];
      const terminator: ProcessTerminator = {
        platform: "linux",
        readStartTicks: pid => (aliveSet.has(pid) ? `ticks-${pid}` : null),
        isAlive: pid => aliveSet.has(pid),
        sendSignal(pid, sig) {
          signalsSent.push(`${pid}:${sig}`);
          if (pid === 4001 && sig === "SIGTERM") aliveSet.delete(pid);
          if (pid === 4002 && sig === "SIGKILL") aliveSet.delete(pid);
        },
      };

      const errors = await stopGenerationProcesses(
        scratch,
        ["graceful.pid", "stubborn.pid", "dead.pid"],
        settings,
        terminator,
      );
      expect(errors).toEqual([]);
      expect(signalsSent).toEqual(["4001:SIGTERM", "4002:SIGTERM", "4002:SIGKILL"]);
      expect(existsSync(pid1)).toBe(false);
      expect(existsSync(pid2)).toBe(false);
      expect(existsSync(pidDead)).toBe(false);

      // Rejects PID 1 and parent traversal
      writeFileSync(join(scratch, "init.pid"), "1\n", "utf8");
      const badErrors = await stopGenerationProcesses(scratch, ["init.pid", "../escape.pid"], settings, terminator);
      expect(badErrors.length).toBe(2);
      expect(badErrors.every(e => e.code === "SERVICE_STOP_FAILED")).toBe(true);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
