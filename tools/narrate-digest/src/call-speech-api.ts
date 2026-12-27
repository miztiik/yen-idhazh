/** How does this run call the speech API it started? */
import {
  ASSESS_PATH, AssessResponseSchema, MODELS_PATH, SpeechModelsResponseSchema, SpeechRefusalSchema, SYNTHESIZE_PATH,
  SynthesizeResponseSchema,
} from "@idhazh/synthesize-speech/contracts";
import type { AssessRequest, SynthesizeRequest } from "@idhazh/synthesize-speech/contracts";
import type { z } from "zod";

export function createSpeechClient(origin: string) {
  async function call<Schema extends z.ZodType>(path: string, schema: Schema, body?: object): Promise<z.infer<Schema>> {
    const response = await fetch(new URL(path, origin), {
      // Model loading and synthesis can outlast the client's default deadline; the job's own limit bounds them.
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      redirect: "error", timeout: false,
    } as RequestInit);
    const reply = await response.json();
    if (!response.ok) throw new Error(`Speech API refused: ${SpeechRefusalSchema.parse(reply).code}`);
    return schema.parse(reply);
  }
  return {
    models: () => call(MODELS_PATH, SpeechModelsResponseSchema),
    synthesize: (request: SynthesizeRequest) => call(SYNTHESIZE_PATH, SynthesizeResponseSchema, request),
    assess: (request: AssessRequest) => call(ASSESS_PATH, AssessResponseSchema, request),
  };
}
export type SpeechClient = ReturnType<typeof createSpeechClient>;
