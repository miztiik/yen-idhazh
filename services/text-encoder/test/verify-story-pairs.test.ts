/** Exercise Stage-2 sequence-pair verification route, unavailable degradation, and NLI classification. */
import { expect, test } from "bun:test";
import { createRootContext, isExactSanitizedSubstring } from "@idhazh/common-contracts";
import { createEncoderApp } from "../src/create-encoder-app";
import {
  ENCODER_VERSION,
  EncoderHealthSchema,
  EncoderIdentitySchema,
  EncoderSettingsSchema,
  HEALTH_PATH,
  LEASE_HEADER,
} from "../src/declare-encoder-contracts";
import {
  DEFAULT_VERIFIER_THRESHOLDS,
  VERIFY_STORY_PAIRS_PATH,
  VERIFY_STORY_PAIRS_VERSION,
  VerifierIdentitySchema,
  VerifierPresetSchema,
  VerifyStoryPairsResultSchema,
} from "../src/declare-verifier-contracts";
import type { EncoderModel } from "../src/load-encoder-model";
import type { VerifierDirectionScores, VerifierModel } from "../src/load-verifier-model";

const LEASE = "ab".repeat(32);
const HOST = "127.0.0.1:8796";

const SETTINGS = EncoderSettingsSchema.parse({
  version: "2026-12-11",
  changelog: [{ version: "2026-12-11", change: "Test Stage-2 verifier bounds." }],
  default_preset_file: "config/text-encoder/presets/embeddinggemma-2-onnx-fp32.json",
  verifier_preset_file: null,
  asset_timeout_ms: 30000,
  max_body_bytes: 1048576,
  body_read_timeout_ms: 5000,
  max_texts: 16,
  max_text_chars: 16384,
  max_work_tokens: 16384,
  max_verify_pairs: 8,
  max_verify_pair_chars: 4096,
  max_verify_work_tokens: 4096,
  max_response_bytes: 1048576,
  request_timeout_ms: 30000,
  lease_bytes: 32,
  logging: { level: "INFO" },
});

const ENCODER_IDENTITY = EncoderIdentitySchema.parse({
  model_id: "onnx-community/embeddinggemma-2-ONNX",
  revision: "a".repeat(40),
  runtime: "transformers-js-onnx-fp32",
  dimensions: 768,
  max_tokens: 8192,
  preset_sha256: "b".repeat(64),
});

function stubEncoderModel(): EncoderModel {
  return {
    tokenize(text) {
      return {
        tokens: Math.max(1, text.split(/\s+/).length),
        async forward() {
          const vec = Array<number>(768).fill(0);
          vec[0] = 1;
          return vec;
        },
      };
    },
    async close() {},
  };
}

function deterministicNliVerifier(
  decide: (first: string, second: string) => VerifierDirectionScores,
  maxTokens = 512,
): VerifierModel {
  const preset = VerifierPresetSchema.parse({
    version: VERIFY_STORY_PAIRS_VERSION,
    changelog: [{ version: VERIFY_STORY_PAIRS_VERSION, change: "Pin test NLI verifier." }],
    model_id: "Xenova/nli-deberta-v3-xsmall",
    revision: "c".repeat(40),
    runtime: "transformers-js-onnx-fp32",
    runtime_versions: { bun: "1.3.13", transformers_js: "4.3.2", onnxruntime_node: "1.30.0" },
    head_kind: "nli_3way",
    label_indices: { contradiction: 0, entailment: 1, neutral: 2 },
    thresholds: DEFAULT_VERIFIER_THRESHOLDS,
    max_tokens: maxTokens,
    threads: 2,
    assets: [
      { path: "config.json", bytes: 100, sha256: "1".repeat(64) },
      { path: "tokenizer.json", bytes: 100, sha256: "2".repeat(64) },
      { path: "tokenizer_config.json", bytes: 100, sha256: "3".repeat(64) },
      { path: "onnx/model.onnx", bytes: 100, sha256: "4".repeat(64) },
    ],
  });
  const identity = VerifierIdentitySchema.parse({
    model_id: preset.model_id,
    revision: preset.revision,
    runtime: preset.runtime,
    head_kind: preset.head_kind,
    max_tokens: preset.max_tokens,
    preset_sha256: "d".repeat(64),
  });
  return {
    preset,
    identity,
    scorePair(first, second) {
      const tokens = first.split(/\s+/).length + second.split(/\s+/).length + 3;
      return {
        tokens,
        async forward() {
          return decide(first, second);
        },
      };
    },
    async close() {},
  };
}

test("returns HTTP 200 unavailable without poisoning encoder health when verifier_preset_file is null", async () => {
  const app = createEncoderApp({
    settings: SETTINGS,
    encoder: ENCODER_IDENTITY,
    model: stubEncoderModel(),
    verifierModel: null,
    lease: LEASE,
    host: HOST,
    context: createRootContext(),
  });
  try {
    const response = await app.fetch(new Request(`http://${HOST}${VERIFY_STORY_PAIRS_PATH}`, {
      method: "POST",
      headers: {
        host: HOST,
        [LEASE_HEADER]: LEASE,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        pairs: [{
          left_title: "Company X reports Q3 earnings",
          left_summary: "Company X posted Q3 revenue of US$2.4 billion on Monday.",
          right_title: "Regulator sues Company X",
          right_summary: "Regulators filed a civil lawsuit against Company X on Tuesday.",
        }],
      }),
    }));
    expect(response.status).toBe(200);
    const body = VerifyStoryPairsResultSchema.parse(await response.json());
    expect(body.status).toBe("unavailable");
    expect(body.verifier).toBeNull();
    expect(body.results).toEqual([{ status: "unavailable", tokens_in: 0 }]);
    expect(body.work.forwards).toBe(0);

    const healthResp = await app.fetch(new Request(`http://${HOST}${HEALTH_PATH}`, {
      headers: { host: HOST, [LEASE_HEADER]: LEASE },
    }));
    expect(healthResp.status).toBe(200);
    expect(EncoderHealthSchema.parse(await healthResp.json())).toMatchObject({
      version: ENCODER_VERSION,
      status: "ready",
    });
  } finally {
    await app.close();
  }
});

test("classifies sequential mutual-non-entailment, paraphrases, context overflow, and pair caps with grounded quotes", async () => {
  const verifierModel = deterministicNliVerifier((first, second) => {
    const combined = `${first} || ${second}`.toLowerCase();
    if (combined.includes("earnings") && combined.includes("lawsuit")) {
      // Sequential events for the same actor: high neutral, near-zero entailment.
      return { kind: "nli_3way", contradiction: 0.08, entailment: 0.06, neutral: 0.86 };
    }
    return { kind: "nli_3way", contradiction: 0.03, entailment: 0.84, neutral: 0.13 };
  }, 40);

  const app = createEncoderApp({
    settings: SETTINGS,
    encoder: ENCODER_IDENTITY,
    model: stubEncoderModel(),
    verifierModel,
    lease: LEASE,
    host: HOST,
    context: createRootContext(),
  });

  try {
    const pairs = [
      {
        left_title: "Meridian Semiconductor reports Q3 earnings",
        left_summary: "Meridian Semiconductor announced Q3 revenue of US$2.4 billion.",
        right_title: "Regulator sues Meridian Semiconductor",
        right_summary: "Securities regulators filed a civil lawsuit against Meridian Semiconductor.",
      },
      {
        left_title: "Oversized context input",
        left_summary: Array.from({ length: 45 }, () => "token").join(" "),
        right_title: "Short input",
        right_summary: "Brief sentence.",
      },
      {
        left_title: "Regulator sues Meridian Semiconductor",
        left_summary: "Securities regulators filed a civil lawsuit against Meridian Semiconductor.",
        right_title: "Meridian Semiconductor hit by enforcement lawsuit",
        right_summary: "Federal regulators sued Meridian Semiconductor over rebate disclosures.",
      },
      {
        left_title: "Over pair budget",
        left_summary: "Another pair after max_verified_pairs is reached.",
        right_title: "Over pair budget right",
        right_summary: "Second pair after max_verified_pairs is reached.",
      },
    ];

    const response = await app.fetch(new Request(`http://${HOST}${VERIFY_STORY_PAIRS_PATH}`, {
      method: "POST",
      headers: {
        host: HOST,
        [LEASE_HEADER]: LEASE,
        "content-type": "application/json",
      },
      body: JSON.stringify({ pairs, max_verified_pairs: 2 }),
    }));
    expect(response.status).toBe(200);
    const result = VerifyStoryPairsResultSchema.parse(await response.json());
    expect(result.status).toBe("ready");
    expect(result.work.forwards).toBe(4);
    expect(result.work.successful_texts).toBe(2);

    const [first, second, third, fourth] = result.results;
    expect(first).toMatchObject({
      status: "completed",
      event_relation: "different_event",
      reason_code: "different_action",
    });
    if (first?.status === "completed") {
      expect(first.left_quotes.length).toBeGreaterThan(0);
      expect(
        isExactSanitizedSubstring(
          first.left_quotes[0]!,
          `${pairs[0]!.left_title}\n${pairs[0]!.left_summary}`,
        ),
      ).toBe(true);
    }

    expect(second).toMatchObject({ status: "context_exceeded" });
    expect(third).toMatchObject({
      status: "completed",
      event_relation: "same_event",
      reason_code: "same_occurrence",
    });
    expect(fourth).toMatchObject({ status: "budget_exhausted" });
  } finally {
    await app.close();
  }
});

test("blocks asymmetric roundup-to-bilateral entailment and returns insufficient_evidence on unnamed alerts", () => {
  const { classifyPairScores } = require("../src/verify-story-pairs") as typeof import("../src/verify-story-pairs");
  // Narrow bilateral entails broad summit roundup (0.88), but roundup does not entail bilateral (0.05).
  const asymmetric = classifyPairScores(
    { kind: "nli_3way", contradiction: 0.04, entailment: 0.88, neutral: 0.08 },
    { kind: "nli_3way", contradiction: 0.04, entailment: 0.05, neutral: 0.91 },
    DEFAULT_VERIFIER_THRESHOLDS,
    true,
  );
  expect(asymmetric.relation).toBe("insufficient_evidence");

  // Bidirectional entailment above min_directional_entail_for_same (0.22) and mean_entail_min (0.55) passes.
  const symmetric = classifyPairScores(
    { kind: "nli_3way", contradiction: 0.03, entailment: 0.72, neutral: 0.25 },
    { kind: "nli_3way", contradiction: 0.05, entailment: 0.44, neutral: 0.51 },
    DEFAULT_VERIFIER_THRESHOLDS,
    true,
  );
  expect(symmetric.relation).toBe("same_event");
});

test("unnamed sentence-initial alert degrades to insufficient_evidence instead of false different_event", async () => {
  const verifierModel = deterministicNliVerifier(() => ({
    kind: "nli_3way",
    contradiction: 0.06,
    entailment: 0.09,
    neutral: 0.85,
  }), 512);
  const app = createEncoderApp({
    settings: SETTINGS,
    encoder: ENCODER_IDENTITY,
    model: stubEncoderModel(),
    verifierModel,
    lease: LEASE,
    host: HOST,
    context: createRootContext(),
  });
  try {
    const response = await app.fetch(new Request(`http://${HOST}${VERIFY_STORY_PAIRS_PATH}`, {
      method: "POST",
      headers: { host: HOST, [LEASE_HEADER]: LEASE, "content-type": "application/json" },
      body: JSON.stringify({
        pairs: [{
          left_title: "Officials confirm morning network outage",
          left_summary: "Authorities reported a serious disruption on Tuesday morning while crews investigated.",
          right_title: "PortMove discloses Rotterdam ransomware outage",
          right_summary: "PortMove BV disclosed that a ransomware intrusion halted Rotterdam container routing on Tuesday.",
        }],
      }),
    }));
    expect(response.status).toBe(200);
    const body = VerifyStoryPairsResultSchema.parse(await response.json());
    expect(body.results[0]).toMatchObject({
      status: "completed",
      event_relation: "insufficient_evidence",
      reason_code: "insufficient_evidence",
    });
  } finally {
    await app.close();
  }
});

