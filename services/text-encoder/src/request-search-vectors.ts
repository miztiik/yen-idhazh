/** How does a caller obtain verified vectors from its owned search encoder? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createChildContext, createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { timeOwnedHttpResponse } from "@idhazh/serve-pipeline-apis/response";
import type { OwnedHttpTiming } from "@idhazh/serve-pipeline-apis/response";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  boundedSearchRequest, SEARCH_ENCODE_PATH, SEARCH_GROUP, SEARCH_LEASE_HEADER,
  SearchBindingSchema, SearchModelConfigSchema, SearchRefusalSchema, SearchSettingsSchema,
  SearchTextsResultSchema,
} from "./declare-search-contracts";
import type { SearchBinding } from "./declare-search-contracts";
import { clipSearchText } from "./clip-search-text";
import { readSearchResponse, SearchVectorsUnavailable } from "./read-search-response";
import { readMatchedSearchContext } from "./read-matched-search-context";
export { SearchVectorsUnavailable } from "./read-search-response";
export type { OwnedHttpTiming as SearchEncodingTiming } from "@idhazh/serve-pipeline-apis/response";

export async function requestSearchVectors(input: {
  root: string;
  binding: SearchBinding;
  texts: readonly string[];
  maxTokens: number;
  operation: OperationMetadata;
  signal: AbortSignal;
  onMatchedResponseContext?: (context: OperationMetadata, durationMs: number) => void;
  observe?: (timing: OwnedHttpTiming) => void;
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
  // The process skips a text past its cap and reads only the first max_tokens tokens of any other: send the head it admits.
  const texts = input.texts.map(text => clipSearchText(text, settings.max_text_chars));

  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += binding.limits.max_texts) {
    input.signal.throwIfAborted();
    const body = boundedSearchRequest(binding.limits).parse({
      texts: texts.slice(start, start + binding.limits.max_texts),
      max_tokens: input.maxTokens,
    });
    const observer = input.observe;
    const operation = observer === undefined ? createChildContext(input.operation) : createRootContext({
      links: [{ traceId: input.operation.traceId, spanId: input.operation.spanId }],
    });
    const timeout = AbortSignal.timeout(binding.limits.request_timeout_ms);
    const url = new URL(SEARCH_ENCODE_PATH, apiOrigin(listener));
    const init = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        [SEARCH_LEASE_HEADER]: binding.lease,
        ...writeTraceContext(operation),
      },
      body: JSON.stringify(body),
      redirect: "error" as const,
      proxy: "",
      signal: AbortSignal.any([input.signal, timeout]),
    };
    const started = performance.now();
    const timing = observer === undefined ? undefined : timeOwnedHttpResponse({
      operation, task: "encode-search-texts", observe: observer,
    });
    let outcome: OwnedHttpTiming["outcome"] = "error";
    try {
      let response: Response;
      try {
        response = await fetch(url, init);
      } catch (error) {
        input.signal.throwIfAborted();
        throw new SearchVectorsUnavailable("Search encoder did not answer", error);
      }
      let bodyEnd: number | undefined;
      const raw = await readSearchResponse(
        response, binding.limits.max_response_bytes, input.signal, timeout,
        () => { bodyEnd = performance.now(); },
      );
      if (bodyEnd !== undefined) timing?.receive(response, bodyEnd);
      if (response.status !== 200) {
        const refusal = SearchRefusalSchema.safeParse(raw);
        if (!refusal.success) throw new Error("Search encoder returned an invalid refusal");
        const message = `Search encoder refused the request: ${refusal.data.code}`;
        if (response.status >= 500) throw new SearchVectorsUnavailable(message);
        throw new Error(message);
      }
      const answer = SearchTextsResultSchema.safeParse(raw);
      if (!answer.success || answer.data.results.length !== body.texts.length) {
        throw new Error("Search encoder returned an invalid result");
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
      if (input.onMatchedResponseContext !== undefined && bodyEnd !== undefined) {
        const received = readMatchedSearchContext(response.headers, operation);
        if (received !== undefined) input.onMatchedResponseContext(received, bodyEnd - started);
      }
      outcome = "success";
    } finally {
      timing?.finish(input.signal.aborted ? "cancelled" : outcome);
    }
  }
  return vectors;
}
