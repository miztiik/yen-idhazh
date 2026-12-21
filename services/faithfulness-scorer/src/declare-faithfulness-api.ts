/** Which private request, model receipt, and connection fields can cross the scorer API? */
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";

import { EVALUATE_VERSION, LEASE_HEADER } from "./declare-faithfulness-evaluation";
import { ModelRepositorySchema } from "./load-faithfulness-settings";

export { EVALUATE_VERSION, LEASE_HEADER };
export const VERSION = "2026-12-16";
export const GROUP = "faithfulness-scorer";
export const SCORE_PATH = `/api/${VERSION}/score-faithfulness-window`;
export const BINDING_ENV = "IDHAZH_FAITHFULNESS_BINDING";
const Positive = z.int().positive();
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const Commit = z.string().regex(/^[0-9a-f]{40}$/);
const Version = z.literal(VERSION);
const RuntimeVersion = z.string().regex(/^[0-9][0-9A-Za-z.+_-]{0,63}$/);

const ReceiptExecution = z.strictObject({
  threads: Positive, max_request_bytes: Positive, request_timeout_ms: Positive,
});

const AssetReceipt20261217 = z.strictObject({
  version: z.literal(EVALUATE_VERSION),
  checkpoint: ModelRepositorySchema,
  conversion: ModelRepositorySchema,
  foundation: ModelRepositorySchema,
  graph: PrivatePathSchema,
  tokenizer: PrivatePathSchema,
  revision: Commit,
  conversion_revision: Commit,
  foundation_revision: Commit,
  weights_sha256: Sha256,
  graph_sha256: Sha256,
  tokenizer_sha256: Sha256,
  execution: ReceiptExecution,
});

const AssetReceipt20261216 = z.strictObject({
  version: Version, graph: PrivatePathSchema, tokenizer: PrivatePathSchema,
  revision: Commit, weights_sha256: Sha256, graph_sha256: Sha256, tokenizer_sha256: Sha256,
  execution: ReceiptExecution,
});

export const AssetReceipt = z.discriminatedUnion("version", [
  AssetReceipt20261217,
  AssetReceipt20261216,
]).meta({
  version: EVALUATE_VERSION,
  readCompatibility: "Read 2026-12-16 receipts and resolve repository identifiers from settings.",
  changelog: [
    { version: EVALUATE_VERSION, change: "Record verified repository identifiers and upstream commits." },
    { version: VERSION, change: "Declare verified local scorer assets." },
  ],
});
export type VerifiedAssetReceipt = z.infer<typeof AssetReceipt>;
export const Startup = z.strictObject({
  ...ApiHostStartupSchema.shape,
  version: Version, group: z.literal(GROUP), nonce: z.uuid(), lease: Sha256,
  settings_path: PrivatePathSchema.optional(),
  assets: AssetReceipt,
});
export type FaithfulnessStartup = z.infer<typeof Startup>;
export const Binding = z.strictObject({
  version: Version, lease: Sha256, revision: Commit,
  weights_sha256: Sha256, graph_sha256: Sha256, tokenizer_sha256: Sha256, request_timeout_ms: Positive,
  runtime: z.strictObject({
    bun: RuntimeVersion, onnxruntime: RuntimeVersion,
    tokenizers: z.string().regex(/^1\.[0-9][0-9A-Za-z.+_-]{0,61}$/),
  }),
});
export const ScoreRequest = z.strictObject({ source_text: z.string().min(1), summary_text: z.string().min(1) });
export const ScoreResult = z.strictObject({ version: Version, score: z.number().min(0).max(1) });

export function readIdentity(startup: FaithfulnessStartup, pid: number) {
  return ApiReadySchema.parse({
    event: "typescript_api_ready", nonce: startup.nonce, pid, port: startup.server.port,
    group: GROUP, modules: enabledModules(GROUP), enabled: true,
  });
}

class ScorerError extends Error {
  constructor(readonly code: string, cause?: unknown) { super(code, { cause }); }
}

export function scorerFailure(): HttpChildFailurePolicy<ScorerError> {
  const capture = (error: unknown, cancelled = false) => error instanceof ScorerError ? error
    : new ScorerError(cancelled ? "FAITHFULNESS_CANCELLED" : "FAITHFULNESS_FAILED", error);
  return {
    create: (code, _message, cause) => new ScorerError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); }
      catch (cleanup) { return new ScorerError(error.code, new AggregateError([error, cleanup])); }
      return error;
    },
    startup(error) {
      const failure = capture(error);
      return { error: failure, packet: { event: "faithfulness_startup_failed", code: failure.code } };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
