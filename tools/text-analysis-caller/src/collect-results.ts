/** How does the caller validate settings and collect spaCy extraction responses? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DispatchInputs } from "./contracts/dispatch-inputs.schema";
import {
  SPACY_ANALYZE_PATH,
  SPACY_SETTINGS_PATH,
  SpacyAnalysisResultSchema,
  SpacyAnalyzeRequestSchema,
  SpacyErrorResultSchema,
  type SpacyHealth,
  SpacyServiceSettingsSchema,
  type SpacyServiceSettings,
  type SpacyAnalyzeRequest,
} from "./contracts/spacy-wire.schema";
import { writeAtomic } from "./write-atomic";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export interface Outcome {
  readonly result?: Record<string, unknown>;
  readonly error?: string;
  readonly incomplete?: boolean;
}

export function saveSpacySettings(
  root: string,
  outputDirectory: string,
): SpacyServiceSettings {
  const spacyBytes = new Uint8Array(readFileSync(join(root, SPACY_SETTINGS_PATH)));
  const spacy = SpacyServiceSettingsSchema.parse(JSON.parse(utf8Decoder.decode(spacyBytes)));
  writeAtomic(join(outputDirectory, "spacy", "settings.json"), spacyBytes);
  return spacy;
}

export function buildSpacyRequest(
  inputs: DispatchInputs,
  health: SpacyHealth,
): SpacyAnalyzeRequest {
  const capability = health.languages.find(item => item.language === "en" && item.enabled);
  if (capability === undefined) {
    throw new Error("English capability is unavailable in spaCy health.");
  }
  const payload: Record<string, unknown> = {
    text: inputs.text,
    language: "en",
    model_profile: inputs.profile,
  };
  if (inputs.feature_mode === "all") {
    payload.features = [...capability.supported_features];
  }
  const request = SpacyAnalyzeRequestSchema.parse(payload);
  if (request.features !== undefined) {
    const supported = new Set(capability.supported_features);
    if (request.features.some(feature => !supported.has(feature))) {
      throw new Error("The selected spaCy features are not supported.");
    }
  }
  return request;
}

export interface NativeHttpResponse {
  readonly status: number;
  readonly bodyBytes: Uint8Array;
}

export async function sendNativeRequest(
  baseUrl: string,
  path: string,
  requestBytes: Uint8Array,
  directory: string,
  connectOrTimeoutMs?: number,
): Promise<NativeHttpResponse> {
  writeAtomic(join(directory, "request.json"), requestBytes);
  const init: RequestInit = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: Buffer.from(requestBytes),
    redirect: "error",
  };
  if (connectOrTimeoutMs !== undefined) {
    init.signal = AbortSignal.timeout(connectOrTimeoutMs);
  }
  const response = await fetch(`${baseUrl}${path}`, init);
  const bodyBytes = new Uint8Array(await response.arrayBuffer());
  writeAtomic(join(directory, "response.json"), bodyBytes);
  return { status: response.status, bodyBytes };
}

export async function collectSpacy(
  baseUrl: string,
  inputs: DispatchInputs,
  health: SpacyHealth,
  outputDirectory: string,
  requestTimeoutMs?: number,
): Promise<Outcome> {
  try {
    const request = buildSpacyRequest(inputs, health);
    const serialized: Record<string, unknown> = {
      text: request.text,
      language: request.language,
    };
    if (request.model_profile !== undefined) serialized.model_profile = request.model_profile;
    if (request.features !== undefined) serialized.features = request.features;
    const response = await sendNativeRequest(
      baseUrl,
      SPACY_ANALYZE_PATH,
      utf8Encoder.encode(JSON.stringify(serialized)),
      join(outputDirectory, "spacy"),
      requestTimeoutMs,
    );
    const decoded: unknown = JSON.parse(utf8Decoder.decode(response.bodyBytes));
    if (response.status === 200 || response.status === 422) {
      const parsedResult = SpacyAnalysisResultSchema.safeParse(decoded);
      if (parsedResult.success) {
        const result = parsedResult.data;
        const capability = health.languages.find(item => item.language === "en" && item.enabled);
        if (capability === undefined) {
          throw new Error("English capability is unavailable.");
        }
        const expectedFeatures = request.features ?? capability.default_features;
        const returnedFeatures = result.features.map(item => item.feature);
        if (
          result.language !== request.language
          || result.model.profile !== request.model_profile
          || returnedFeatures.length !== expectedFeatures.length
          || returnedFeatures.some((name, index) => name !== expectedFeatures[index])
        ) {
          throw new Error("The spaCy response does not match the request.");
        }
        return {
          result: result as unknown as Record<string, unknown>,
          incomplete: result.status !== "complete",
        };
      }
      if (response.status !== 422) {
        throw new Error("Invalid spaCy 200 response.");
      }
    }
    const error = SpacyErrorResultSchema.parse(decoded);
    return { error: `${error.error.code}: ${error.error.message}` };
  } catch {
    return { error: "The spaCy request failed or returned an invalid response." };
  }
}
