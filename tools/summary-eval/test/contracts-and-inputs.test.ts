/** Do summary-eval Zod contracts validate committed settings, inputs, model presets, and turn markers? */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LLAMA_SERVING_CONTRACT_VERSION, type ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { loadFaithfulnessCallerSettings } from "../src/contracts/faithfulness-wire.schema";
import {
  describeSummaryEvalArtifactSchemas, OBSERVED_PREPARATION_VERSION, PreparedRunSchema, SUMMARY_EVAL_VERSION, type PreparedRun,
} from "../src/contracts/summary-eval-artifacts.schema";
import { ApiDeploymentConfigurationSchema, loadUnievalCallerSettings } from "../src/contracts/unieval-wire.schema";
import { loadWorkflowSettings } from "../src/contracts/workflow-settings.schema";
import {
  buildConstrainedSummaryPayload,
  deriveTurnMarkersFromRenderings,
  extractCompletionAnswerContent,
  PROBE_FOLLOW_UP,
  PROBE_REPLY,
  PROBE_SYSTEM,
  PROBE_USER,
} from "../src/derive-turn-markers";
import { parseManualEventObject } from "../src/read-dispatch-inputs";
import { stageRunConfiguration, verifyEvaluationPresetSource } from "../src/stage-evaluation-config";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));

describe("committed configuration contracts", () => {
  test("validates committed workflow.json, faithfulness-scorer.json, and unieval settings", () => {
    const workflow = loadWorkflowSettings(REPO_ROOT);
    expect(workflow.pipeline_name).toBe("summary-eval-tests");
    expect(workflow.generation_instruction.length).toBeGreaterThan(20);

    const faithfulness = loadFaithfulnessCallerSettings(REPO_ROOT);
    expect(faithfulness.version).toBe("2026-12-17");
    expect(faithfulness.checkpoint).toBe("vectara/hallucination_evaluation_model");
    expect(faithfulness.scoring.chunk_words).toBe(5000);

    const unieval = loadUnievalCallerSettings(REPO_ROOT);
    expect(unieval.version).toBe("2026-11-08");
    expect(unieval.api.listener.host).toBe("127.0.0.1");
    expect(unieval.api.listener.port).toBe(3011);
  });

  test("accepts 2026-12-17, 2026-11-08, and 2026-11-07 api.json shapes while rejecting listener collisions", () => {
    const listener3011 = { host: "127.0.0.1", port: 3011, max_body_bytes: 1024, body_read_timeout_ms: 1000 };
    const listener3010 = { host: "127.0.0.1", port: 3010, max_body_bytes: 1024, body_read_timeout_ms: 1000 };
    const base = {
      logging: { level: "INFO", max_event_bytes: 4096 },
      log_directory: "services/summary_evaluator/var/server-logs",
      shutdown_timeout_ms: 15000,
    };

    expect(
      ApiDeploymentConfigurationSchema.safeParse({
        ...base,
        version: "2026-12-17",
        propagate_trace_context: true,
        listeners: { unieval: listener3011 },
      }).success,
    ).toBe(true);

    expect(
      ApiDeploymentConfigurationSchema.safeParse({
        ...base,
        version: "2026-11-08",
        propagate_trace_context: true,
        listeners: { hhem: listener3010, unieval: listener3011 },
      }).success,
    ).toBe(true);

    expect(
      ApiDeploymentConfigurationSchema.safeParse({
        ...base,
        version: "2026-11-07",
        listeners: { hhem: listener3010, unieval: listener3011 },
      }).success,
    ).toBe(true);

    // Colliding ports must fail.
    expect(
      ApiDeploymentConfigurationSchema.safeParse({
        ...base,
        version: "2026-11-08",
        propagate_trace_context: true,
        listeners: { hhem: listener3011, unieval: listener3011 },
      }).success,
    ).toBe(false);
  });

  test("exports strict JSON Schemas for both preparation versions and existing downstream artifacts", () => {
    const { PreparedRun, ...schemas } = describeSummaryEvalArtifactSchemas();
    expect(PreparedRun.version).toBe(OBSERVED_PREPARATION_VERSION);
    expect(PreparedRun.oneOf?.map(shape => typeof shape === "object" && shape.additionalProperties)).toEqual([false, false]);
    for (const schema of Object.values(schemas)) {
      const record = schema as Record<string, unknown>;
      expect(record.version).toBe(SUMMARY_EVAL_VERSION);
      expect(record.additionalProperties).toBe(false);
    }
  });

  test("completed preparation binds the selected identity to the observed model and release", () => {
    const identity = {
      models_file: "models/example.json", declaration_sha256: "a".repeat(64),
      model_id: "example", repo: "fixtures/models", revision: "b".repeat(40), filename: "example.gguf",
      sha256: "c".repeat(64), quantisation: "Q4",
    };
    const common = {
      run: { run_id: "12", attempt: 1, git_sha: "d".repeat(40), started_at: "2026-12-01T10:00:00Z" },
      source_sha256: "e".repeat(64), reference_summary_sha256: null, evaluate_relevance: false,
      selected: identity, status: "complete" as const, errors: [],
    };
    expect(PreparedRunSchema.parse({ ...common, version: SUMMARY_EVAL_VERSION }).selected).toEqual(identity);
    const current = {
      ...common, version: OBSERVED_PREPARATION_VERSION,
      model_observation: {
        version: LLAMA_SERVING_CONTRACT_VERSION, models_file: identity.models_file,
        preset_sha256: identity.declaration_sha256, model_id: identity.model_id,
        files: [{
          repo: identity.repo, revision: identity.revision, file: identity.filename, byte_count: 7,
          content_id: { kind: "sha256", digest: identity.sha256 },
        }],
      } satisfies ModelObservation,
      llama_cpp_release: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "f".repeat(64) },
    } satisfies PreparedRun;
    expect(PreparedRunSchema.parse(current)).toEqual(current);
    expect(PreparedRunSchema.safeParse({ ...current, model_observation: null }).success).toBe(false);
    expect(PreparedRunSchema.safeParse({
      ...current, selected: { ...identity, sha256: "1".repeat(64) },
    }).success).toBe(false);
  });
});

describe("dispatch input parsing and model selection", () => {
  test("normalizes empty optional strings, parses boolean strings, and rejects null or oversized inputs", () => {
    const parsed = parseManualEventObject(
      {
        inputs: {
          source_text: "Town council approved a riverfront library.",
          reference_summary_text: "",
          evaluate_relevance: "true",
          consistency_source_mode: "",
          models_file: "",
        },
      },
      4096,
    );
    expect(parsed.evaluate_relevance).toBe(true);
    expect(parsed.reference_summary_text).toBeUndefined();
    expect(parsed.reference_summary_sha256).toBeNull();
    expect(parsed.consistency_source_mode).toBeUndefined();

    expect(() =>
      parseManualEventObject({ inputs: { source_text: "   " } }, 4096),
    ).toThrow("The named dispatch inputs are invalid.");

    expect(() =>
      parseManualEventObject({ inputs: { source_text: "Valid.", reference_summary_text: null } }, 4096),
    ).toThrow("The named dispatch inputs are invalid.");

    expect(() =>
      parseManualEventObject({ inputs: { source_text: "x".repeat(512) } }, 128),
    ).toThrow("The dispatch input exceeds its byte allowance.");
  });

  test("stages the configured preset and refuses changed preset bytes", async () => {
    const preset = await readServingPreset({ configRoot: join(REPO_ROOT, "config") });
    const identity = { models_file: preset.models_file, declaration_sha256: preset.preset_sha256 };
    const scratch = mkdtempSync(join(tmpdir(), "summary-eval-stage-"));
    try {
      stageRunConfiguration(REPO_ROOT, scratch, preset.models_file);
      expect(() => verifyEvaluationPresetSource(scratch, "", identity)).not.toThrow();

      // Tampering with staged declaration bytes fails verification.
      writeFileSync(join(scratch, "config", preset.models_file), "{}", "utf8");
      expect(() => verifyEvaluationPresetSource(scratch, "", identity)).toThrow(
        "The saved generation does not match this run, source and model.",
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe("turn marker derivation and completion decoding", () => {
  test("derives ChatML markers, rejects unsanitized custom markers, and strips inline reasoning", async () => {
    const plain = `<|im_start|>system\n${PROBE_SYSTEM}<|im_end|>\n<|im_start|>user\n${PROBE_USER}<|im_end|>\n<|im_start|>assistant\n`;
    const thinking = `<|im_start|>system\n${PROBE_SYSTEM}<|im_end|>\n<|im_start|>user\n${PROBE_USER}<|im_end|>\n<|im_start|>assistant\n<think>\n`;
    const history = `<|im_start|>user\n${PROBE_USER}<|im_end|>\n<|im_start|>assistant\n${PROBE_REPLY}<|im_end|>\n<|im_start|>user\n${PROBE_FOLLOW_UP}<|im_end|>\n<|im_start|>assistant\n`;

    const markers = deriveTurnMarkersFromRenderings({
      modelId: "recorded-template",
      plain,
      thinking,
      history,
      thinkingClose: null,
    });
    expect(markers.systemPlacement).toBe("own_turn");
    expect(markers.turnClosing).toBe("<|im_end|>\n");

    // Plain prose markers that the cleaner does not strip must be refused at the trust boundary.
    expect(() =>
      deriveTurnMarkersFromRenderings({
        modelId: "unsafe-prose-template",
        plain: `ROLE_system: ${PROBE_SYSTEM}\nEND_TURN\nROLE_user: ${PROBE_USER}\nEND_TURN\nREPLY: `,
        thinking: `ROLE_system: ${PROBE_SYSTEM}\nEND_TURN\nROLE_user: ${PROBE_USER}\nEND_TURN\nREPLY: `,
        history: `ROLE_user: ${PROBE_USER}\nEND_TURN\nREPLY: ${PROBE_REPLY}\nEND_TURN\nROLE_user: ${PROBE_FOLLOW_UP}\nEND_TURN\nREPLY: `,
        thinkingClose: null,
      }),
    ).toThrow();

    const selected = await readServingPreset({ configRoot: join(REPO_ROOT, "config") });
    const payload = buildConstrainedSummaryPayload({
      entry: selected.entry,
      systemPrompt: "Summarize faithfully.",
      sourceText: "Source article.",
      markers,
    });
    expect(payload.stream).toBe(false);
    expect(payload.chat_template_kwargs).toEqual({ enable_thinking: false });

    const stripped = extractCompletionAnswerContent(
      "<think>Reasoning trace</think>\n{\"title\":\"T\",\"summary\":\"S\"}",
      null,
      ["<think>", "</think>"],
    );
    expect(stripped).toBe("{\"title\":\"T\",\"summary\":\"S\"}");

    expect(() =>
      extractCompletionAnswerContent("<think>Unfinished", null, ["<think>", "</think>"]),
    ).toThrow();
  });
});
