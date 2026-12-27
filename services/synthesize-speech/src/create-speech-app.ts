/** Which job-local routes list the voice models and turn text into speech? */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import {
  declareSynthesizeRequest, HEALTH_PATH, MODELS_PATH, SPEECH_API_VERSION, SpeechHealthSchema, SpeechModelsResponseSchema,
  SpeechRefusal, SpeechRefusalSchema, SYNTHESIZE_PATH, SynthesizeResponseSchema,
} from "./declare-speech-contracts";
import type { SpeechRefusalCode } from "./declare-speech-contracts";
import type { SpeechConfig } from "./load-speech-config";
import { createSpeechSynthesizer } from "./synthesize-speech";

type Route = Context<{ Bindings: ApiBindings }>;
const headers = { "Cache-Control": "no-store" };

export function createSpeechApp(config: SpeechConfig): ApiApplication {
  const { settings, registry } = config;
  const synthesizer = createSpeechSynthesizer(config);
  const requestSchema = declareSynthesizeRequest(settings.max_text_chars);
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const refuse = (c: Route, code: SpeechRefusalCode, status: ContentfulStatusCode) =>
    c.json(SpeechRefusalSchema.parse({ version: SPEECH_API_VERSION, code }), status, headers);

  app.get(HEALTH_PATH, c => c.json(SpeechHealthSchema.parse({
    version: SPEECH_API_VERSION, status: "ok", loaded_model: synthesizer.heldModel(),
  }), 200, headers));

  app.get(MODELS_PATH, c => c.json(SpeechModelsResponseSchema.parse({
    version: SPEECH_API_VERSION,
    models: Object.entries(registry.models).map(([id, model]) => ({
      id, repo: model.repo, revision: model.revision, license: model.license, engine: model.engine,
      default_voices: model.default_voices,
      voices: Object.entries(model.voices).map(([voice, spec]) => ({ id: voice, gender: spec.gender, accent: spec.accent })),
    })),
  }), 200, headers));

  app.post(SYNTHESIZE_PATH, async c => {
    c.env?.disableIdleTimeout?.();
    let body: unknown;
    try {
      body = await readOperatorCommand(c.req.raw, settings.max_body_bytes, {
        ms: settings.body_read_timeout_ms, onCleanupError: () => {},
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        return refuse(c, error.status === 413 ? "BODY_TOO_LARGE" : "INVALID_REQUEST", error.status);
      }
      if (error instanceof SyntaxError) return refuse(c, "INVALID_REQUEST", 400);
      throw error;
    }
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) return refuse(c, "INVALID_REQUEST", 422);
    try {
      return c.json(SynthesizeResponseSchema.parse(await synthesizer.synthesize(parsed.data)), 200, headers);
    } catch (error) {
      if (error instanceof SpeechRefusal) return refuse(c, error.code, 422);
      // The reason names a file or a graph node; request text never reaches it.
      writeEventLine({
        event: "speech_synthesis_failed", model: parsed.data.model,
        reason: (error instanceof Error ? error.message : "unknown error").slice(0, 300),
      });
      return refuse(c, "SYNTHESIS_FAILED", 500);
    }
  });

  app.notFound(c => refuse(c, "NOT_FOUND", 404));

  return {
    maxRequestBodyBytes: settings.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings ?? {}),
    close: () => synthesizer.close(),
  };
}
