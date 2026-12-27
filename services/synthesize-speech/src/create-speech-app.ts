/** Which job-local routes list the voice models, turn text into speech and assess it? */
import { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createSpeechAssessor } from "./assess-speech";
import {
  ASSESS_PATH, AssessResponseSchema, declareAssessRequest, declareSynthesizeRequest, HEALTH_PATH, MODELS_PATH,
  SPEECH_API_VERSION, SpeechHealthSchema, SpeechModelsResponseSchema, SpeechRefusal, SpeechRefusalSchema, SYNTHESIZE_PATH,
  SynthesizeResponseSchema,
} from "./declare-speech-contracts";
import type { SpeechRefusalCode } from "./declare-speech-contracts";
import type { SpeechConfig } from "./load-speech-config";
import { createPhonemizers } from "./phonemize-text";
import { createSpeechSynthesizer } from "./synthesize-speech";
import { createTurns } from "./take-turns";

type Route = Context<{ Bindings: ApiBindings }>;
const headers = { "Cache-Control": "no-store" };

export function createSpeechApp(config: SpeechConfig): ApiApplication {
  const { settings, registry } = config;
  const phonemizers = createPhonemizers();
  const synthesizer = createSpeechSynthesizer(config, phonemizers);
  const assessor = createSpeechAssessor(config, phonemizers);
  const turns = createTurns();
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const refuse = (c: Route, code: SpeechRefusalCode, status: ContentfulStatusCode) =>
    c.json(SpeechRefusalSchema.parse({ version: SPEECH_API_VERSION, code }), status, headers);

  function command<Request extends z.ZodType, Response extends z.ZodType>(
    path: string,
    schemas: { request: Request; response: Response },
    failureCode: SpeechRefusalCode,
    run: (request: z.infer<Request>) => Promise<z.infer<Response>>,
  ) {
    app.post(path, async c => {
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
      const parsed = schemas.request.safeParse(body);
      if (!parsed.success) return refuse(c, "INVALID_REQUEST", 422);
      try {
        const result = await turns.take(() => run(parsed.data as z.infer<Request>));
        return c.json(schemas.response.parse(result) as object, 200, headers);
      } catch (error) {
        if (error instanceof SpeechRefusal) return refuse(c, error.code, 422);
        // The reason names a file or a graph node; request text never reaches it.
        writeEventLine({
          event: "speech_command_failed", path,
          reason: (error instanceof Error ? error.message : "unknown error").slice(0, 300),
        });
        return refuse(c, failureCode, 500);
      }
    });
  }

  app.get(HEALTH_PATH, c => c.json(SpeechHealthSchema.parse({
    version: SPEECH_API_VERSION, status: "ok", loaded_model: synthesizer.heldModel(),
  }), 200, headers));

  app.get(MODELS_PATH, c => c.json(SpeechModelsResponseSchema.parse({
    version: SPEECH_API_VERSION,
    models: Object.entries(registry.models).map(([id, model]) => ({
      id, repo: model.repo, revision: model.revision, license: model.license, engine: model.engine,
      default_voices: model.default_voices,
      voices: Object.entries(model.voices).map(([voice, spec]) =>
        ({ id: voice, gender: spec.gender, accent: spec.accent, phonemes: spec.phonemes })),
    })),
  }), 200, headers));

  command(SYNTHESIZE_PATH,
    { request: declareSynthesizeRequest(settings.max_text_chars), response: SynthesizeResponseSchema },
    "SYNTHESIS_FAILED", request => synthesizer.synthesize(request));
  command(ASSESS_PATH,
    { request: declareAssessRequest(settings.max_text_chars), response: AssessResponseSchema },
    "ASSESSMENT_FAILED", request => assessor.assess(request));

  app.notFound(c => refuse(c, "NOT_FOUND", 404));

  return {
    maxRequestBodyBytes: settings.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings ?? {}),
    async close() {
      await turns.drain();
      await Promise.all([synthesizer.close(), assessor.close()]);
    },
  };
}
