/** Read a private, versioned startup packet before the encoder opens a listener. */
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { z } from "zod";
import {
  ENCODER_GROUP, ENCODER_VERSION, EncoderBindingSchema, EncoderIdentitySchema, PresetFileSchema,
} from "./declare-encoder-contracts";

export const EncoderStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  version: z.literal(ENCODER_VERSION), group: z.literal(ENCODER_GROUP), nonce: z.uuid(),
  settings: PrivatePathSchema, preset: PresetFileSchema, assets: PrivatePathSchema,
  encoder: EncoderIdentitySchema, lease: EncoderBindingSchema.shape.lease,
}).meta({
  version: ENCODER_VERSION,
  readCompatibility: "current_only; private parent and child advance together",
  changelog: [{ version: ENCODER_VERSION, change: "Capture verified native settings, preset and lease." }],
});
export type EncoderStartup = z.infer<typeof EncoderStartupSchema>;

export function readEncoderApiIdentity(startup: EncoderStartup, pid: number) {
  return ApiReadySchema.parse({
    event: "typescript_api_ready", nonce: startup.nonce, pid, port: startup.server.port,
    group: startup.group, modules: enabledModules(startup.group), enabled: true,
  });
}

export class EncoderTaskError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super(`Text encoder task failed (${code})`, { cause });
  }
}

export const StartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"), code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export function encoderFailurePolicy(): HttpChildFailurePolicy<EncoderTaskError> {
  const capture = (error: unknown, cancelled = false) => error instanceof EncoderTaskError ? error
    : new EncoderTaskError(cancelled ? "ENCODER_CANCELLED" : "ENCODER_TASK_FAILED", error);
  return {
    create: (code, _message, cause) => new EncoderTaskError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); }
      catch (cleanup) { return new EncoderTaskError(error.code, new AggregateError([error, cleanup])); }
      return error;
    },
    startup(error) {
      const retained = capture(error);
      return { error: retained, packet: StartupFailureSchema.parse({
        event: "typescript_api_startup_failed", code: retained.code,
      }) };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
