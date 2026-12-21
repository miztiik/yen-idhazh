import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { selectHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import {
  boundedSearchRequest, describeSearchRoutes, SEARCH_BINDING_VARIABLE, SEARCH_DIMENSIONS, SEARCH_GROUP,
  SEARCH_NORMALIZATION, SEARCH_POOLING, SEARCH_VERSION, SearchBindingSchema, SearchModelConfigSchema,
  SearchModelMetadataSchema, SearchSettingsSchema, SearchTextsResultSchema,
} from "../src/declare-search-contracts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
// [CLS], one token and [SEP]: the smallest cap that can hold a sentence.
const sentenceFloor = 3;
const readJson = (path: string): Promise<unknown> => Bun.file(join(root, path)).json();
type RawConfig = {
  assist: { max_tokens: number; model_digests: Record<string, string> };
  classification_encoding: {
    max_tokens: number; model_file: string; model_digests: Record<string, string> } & Record<string, unknown>;
};

async function readCommittedInputs() {
  const raw = await readJson("config/idhazh.json") as RawConfig;
  const config = SearchModelConfigSchema.parse(raw);
  const settings = SearchSettingsSchema.parse(await readJson("config/text-encoder/search-settings.json"));
  const model = SearchModelMetadataSchema.parse(
    await readJson(join(config.classification_encoding.asset_directory, "config.json")));
  return { raw, config, settings, model, capacity: model.max_position_embeddings };
}

test("the committed listener map and settings agree with the contract", async () => {
  expect(enabledModules(SEARCH_GROUP)).toEqual([SEARCH_GROUP]);
  const listeners = await readJson("config/hono-server.json");
  expect(() => selectHonoSettings(listeners, SEARCH_GROUP)).not.toThrow();
  const { settings } = await readCommittedInputs();
  // The default engine level is the arithmetic every published vector was written with.
  expect(settings.graph_optimization_level).toBe("all");
  const refused = (patch: Record<string, unknown>) => !SearchSettingsSchema.safeParse({ ...settings, ...patch }).success;
  expect(refused({})).toBe(false);
  expect(refused({ unknown_knob: 1 })).toBe(true);
  expect(refused({ graph_optimization_level: "turbo" })).toBe(true);
  expect(refused({ max_text_chars: settings.max_body_bytes + 1 })).toBe(true);
  expect(refused({ lease_bytes: 15 })).toBe(true);
});

test("the model readers accept what backend/idhazh/contracts/knobs/classification_encoding.py validates and refuse what the loader cannot implement", async () => {
  const { raw, model } = await readCommittedInputs();
  const file = raw.classification_encoding.model_file;
  const refused = (change: (copy: RawConfig) => void) => {
    const copy = structuredClone(raw);
    change(copy);
    return !SearchModelConfigSchema.safeParse(copy).success;
  };
  expect(refused(() => undefined)).toBe(false);
  expect(refused(copy => { copy.classification_encoding.pooling = "cls"; })).toBe(true);
  expect(refused(copy => { copy.classification_encoding.normalization = "none"; })).toBe(true);
  expect(refused(copy => { copy.classification_encoding.dimensions = 2 * SEARCH_DIMENSIONS; })).toBe(true);
  expect(refused(copy => { copy.assist.model_digests[file] = "0".repeat(64); })).toBe(true);
  expect(refused(copy => { delete copy.assist.model_digests["special_tokens_map.json"]; })).toBe(true);
  expect(refused(copy => {
    delete copy.assist.model_digests["config.json"];
    delete copy.classification_encoding.model_digests["config.json"];
  })).toBe(true);
  const accepts = (value: unknown) => SearchModelMetadataSchema.safeParse(value).success;
  expect(accepts({ ...model, unrelated: true })).toBe(true);
  expect(accepts({ ...model, hidden_size: 2 * SEARCH_DIMENSIONS })).toBe(false);
  expect(accepts({ ...model, max_position_embeddings: 0 })).toBe(false);
  expect(accepts({ hidden_size: model.hidden_size })).toBe(false);
});

test("requests refuse unknown fields and caps outside both Python knobs and the model's capacity", async () => {
  const { raw, settings, capacity } = await readCommittedInputs();
  const request = boundedSearchRequest({ max_texts: settings.max_texts, max_tokens: capacity });
  const accepts = (value: unknown) => request.safeParse(value).success;
  const cap = raw.assist.max_tokens;
  for (const max_tokens of [cap, raw.classification_encoding.max_tokens, sentenceFloor, capacity]) {
    expect(accepts({ texts: ["text"], max_tokens }), `cap ${max_tokens}`).toBe(true);
  }
  for (const max_tokens of [0, sentenceFloor - 1, capacity + 1, cap + 0.5, `${cap}`]) {
    expect(accepts({ texts: ["text"], max_tokens }), `cap ${max_tokens}`).toBe(false);
  }
  expect(accepts({ texts: ["valid \u{1f30d}"], max_tokens: cap })).toBe(true);
  expect(accepts({ texts: ["broken \ud800"], max_tokens: cap })).toBe(false);
  expect(accepts({ texts: ["text"], max_tokens: cap, preset: "other" })).toBe(false);
  expect(accepts({ texts: ["text"] })).toBe(false);
  expect(accepts({ texts: [], max_tokens: cap })).toBe(false);
  expect(accepts({ texts: Array(settings.max_texts + 1).fill("text"), max_tokens: cap })).toBe(false);
});

test("the generated OpenAPI declares the three search routes and the bounded request", async () => {
  const { settings, capacity } = await readCommittedInputs();
  const document = JSON.parse(JSON.stringify(describeSearchRoutes(
    boundedSearchRequest({ max_texts: settings.max_texts, max_tokens: capacity })))) as {
    openapi: string; info: { version: string }; paths: Record<string, Record<string, unknown>>;
    components: {
      securitySchemes: Record<string, { name: string }>;
      schemas: Record<string, { additionalProperties?: boolean; properties: Record<string, Record<string, number>> }>;
    };
  };
  expect(document.openapi).toBe("3.1.0");
  expect(document.info.version).toBe(SEARCH_VERSION);
  expect(Object.entries(document.paths).map(([path, operations]) => [path, Object.keys(operations)])).toEqual([
    ["/api/2026-12-17/encode-search-texts", ["post"]],
    ["/api/2026-12-17/get-search-encoder-health", ["get"]],
    ["/api/2026-12-17/get-search-encoder-schema", ["get"]],
  ]);
  expect(document.components.securitySchemes.SearchLease?.name).toBe("x-idhazh-search-encoder-lease");
  const declared = Object.keys(document.components.schemas);
  for (const ref of JSON.stringify(document.paths).match(/(?<=#\/components\/schemas\/)\w+/g) ?? []) {
    expect(declared, ref).toContain(ref);
  }
  const bounded = document.components.schemas.SearchTextsRequest;
  expect(bounded?.additionalProperties).toBe(false);
  expect(bounded?.properties.max_tokens).toMatchObject({ minimum: sentenceFloor, maximum: capacity });
  expect(bounded?.properties.texts).toMatchObject({ minItems: 1, maxItems: settings.max_texts });
});

test("results reconcile their work and the binding names no address", async () => {
  const { config, settings, capacity } = await readCommittedInputs();
  const encoding = config.classification_encoding;
  const encoder = {
    model_id: encoding.model_id, dimensions: SEARCH_DIMENSIONS, pooling: SEARCH_POOLING,
    normalization: SEARCH_NORMALIZATION, weights_sha256: encoding.model_digests[encoding.model_file],
    graph_optimization_level: settings.graph_optimization_level,
    runtime_versions: { bun: Bun.version, transformers_js: "0.0.0", onnxruntime_node: "0.0.0" },
  };
  const vector = Array.from({ length: SEARCH_DIMENSIONS }, (_, index) => index === 0 ? 1 : 0);
  const work = { tokens_in: 9, successful_texts: 1, forwards: 1, model_seconds: 0.01, elapsed_ms: 12, skips: 1 };
  const result = {
    version: SEARCH_VERSION, encoder, work,
    results: [{ status: "encoded", tokens_in: 9, vector }, { status: "skipped", code: "EMPTY_TEXT", tokens_in: 0 }],
  };
  const accepts = (value: unknown) => SearchTextsResultSchema.safeParse(value).success;
  expect(accepts(result)).toBe(true);
  expect(accepts({ ...result, work: { ...work, forwards: 2 } })).toBe(false);
  expect(accepts({ ...result, work: { ...work, skips: 0 } })).toBe(false);
  expect(accepts({ ...result, work: { ...work, tokens_in: 10 } })).toBe(false);
  expect(accepts({ ...result, results: [{ status: "encoded", tokens_in: 9, vector: vector.slice(0, -1) }, result.results[1]] })).toBe(false);
  expect(accepts({ ...result, results: [{ status: "encoded", tokens_in: 9, vector: vector.map(() => 0) }, result.results[1]] })).toBe(false);
  for (const code of ["TOKEN_LIMIT", "WORK_LIMIT"]) {
    expect(accepts({ ...result, results: [result.results[0], { status: "skipped", code, tokens_in: 0 }] }), code).toBe(false);
  }
  expect(accepts({ ...result, preset: "other" })).toBe(false);

  const binding = {
    version: SEARCH_VERSION, lease: "ab".repeat(settings.lease_bytes), encoder,
    limits: {
      max_texts: settings.max_texts, max_tokens: capacity,
      request_timeout_ms: settings.request_timeout_ms, max_response_bytes: settings.max_response_bytes,
    },
  };
  const bindable = (value: unknown) => SearchBindingSchema.safeParse(value).success;
  expect(SEARCH_BINDING_VARIABLE).toBe("IDHAZH_SEARCH_ENCODER_BINDING");
  expect(bindable(binding)).toBe(true);
  expect(bindable({ ...binding, origin: "http://127.0.0.1:1" })).toBe(false);
  expect(bindable({ ...binding, lease: "ab".repeat(15) })).toBe(false);
  expect(bindable({ ...binding, limits: { ...binding.limits, max_tokens: sentenceFloor - 1 } })).toBe(false);
});
