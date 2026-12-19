/** How does a caller obtain verified vectors from its owned search encoder? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  boundedSearchRequest, SEARCH_ENCODE_PATH, SEARCH_GROUP, SEARCH_LEASE_HEADER,
  SearchBindingSchema, SearchModelConfigSchema, SearchRefusalSchema, SearchSettingsSchema,
  SearchTextsResultSchema,
} from "./declare-search-contracts";
import type { SearchBinding } from "./declare-search-contracts";

export class SearchVectorsUnavailable extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
  }
}

export async function requestSearchVectors(input: {
  root: string;
  binding: SearchBinding;
  texts: readonly string[];
  maxTokens: number;
  operation: OperationMetadata;
  signal: AbortSignal;
}): Promise<number[][]> {
  // Do not include an invalid binding in an exception: it contains the lease.
  const parsedBinding = SearchBindingSchema.safeParse(input.binding);
  if (!parsedBinding.success) throw new Error("Invalid search encoder binding");
  const binding = parsedBinding.data;
  const readJson = async (path: string): Promise<unknown> =>
    JSON.parse(await readFile(join(input.root, path), "utf8"));
  const [listener, model, settings] = await Promise.all([
    loadHonoSettings(input.root, SEARCH_GROUP),
    readJson("config/idhazh.json").then(value => SearchModelConfigSchema.parse(value)),
    readJson("config/text-encoder/search-settings.json").then(value => SearchSettingsSchema.parse(value)),
  ]);
  const encoding = model.classification_encoding;
  if (binding.encoder.model_id !== encoding.model_id
    || binding.encoder.weights_sha256 !== encoding.model_digests[encoding.model_file]
    || binding.encoder.graph_optimization_level !== settings.graph_optimization_level
    || binding.limits.max_texts !== settings.max_texts
    || binding.limits.request_timeout_ms !== settings.request_timeout_ms
    || binding.limits.max_response_bytes !== settings.max_response_bytes) {
    throw new Error("Search encoder binding disagrees with committed settings");
  }
  boundedSearchRequest(binding.limits).shape.max_tokens.parse(input.maxTokens);
  if (input.texts.length === 0) return [];

  const vectors: number[][] = [];
  for (let start = 0; start < input.texts.length; start += binding.limits.max_texts) {
    input.signal.throwIfAborted();
    const body = boundedSearchRequest(binding.limits).parse({
      texts: input.texts.slice(start, start + binding.limits.max_texts),
      max_tokens: input.maxTokens,
    });
    let response: Response;
    let raw: unknown;
    try {
      response = await fetch(new URL(SEARCH_ENCODE_PATH, apiOrigin(listener)), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Accept-Encoding": "identity",
          [SEARCH_LEASE_HEADER]: binding.lease,
          ...writeTraceContext(input.operation),
        },
        body: JSON.stringify(body),
        redirect: "error",
        proxy: "",
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(binding.limits.request_timeout_ms)]),
      });
      raw = await readOwnedResponse(response, binding.limits.max_response_bytes);
    } catch (error) {
      input.signal.throwIfAborted();
      throw new SearchVectorsUnavailable("Search encoder did not answer", error);
    }
    if (response.status !== 200) {
      const refusal = SearchRefusalSchema.safeParse(raw);
      throw new SearchVectorsUnavailable(
        `Search encoder refused the request: ${refusal.success ? refusal.data.code : `HTTP ${response.status}`}`,
      );
    }
    const answer = SearchTextsResultSchema.safeParse(raw);
    if (!answer.success || answer.data.results.length !== body.texts.length) {
      throw new SearchVectorsUnavailable("Search encoder returned an invalid result");
    }
    if (!isDeepStrictEqual(answer.data.encoder, binding.encoder)) {
      throw new Error("Search encoder response identity disagrees with its binding");
    }
    for (const result of answer.data.results) {
      if (result.status !== "encoded") {
        throw new SearchVectorsUnavailable(`Search encoder skipped a text: ${result.code}`);
      }
      vectors.push(result.vector);
    }
  }
  return vectors;
}
