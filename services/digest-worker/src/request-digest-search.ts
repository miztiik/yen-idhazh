/** Measure only search batches whose owned responses return matched trace contexts. */
import { createChildContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { SearchBindingSchema } from "@idhazh/text-encoder/search-contracts";
import type { SearchBinding } from "@idhazh/text-encoder/search-contracts";
import { requestSearchVectors } from "@idhazh/text-encoder/search-vectors";
import { measureDigestOperations } from "./measure-digest-operations";
import { createDigestTrace } from "./record-digest-trace";
import { observeDigestSearch } from "./observe-digest-search";

export async function requestDigestSearch(input: {
  root: string;
  binding: SearchBinding;
  texts: readonly string[];
  maxTokens: number;
  signal: AbortSignal;
  operation: OperationMetadata;
  observations?: ReturnType<typeof measureDigestOperations>;
  trace?: ReturnType<typeof createDigestTrace>;
  traceName: "analyze" | "score";
}): Promise<number[][]> {
  const vectors: number[][] = [];
  const binding = SearchBindingSchema.parse(input.binding);
  for (let start = 0; start < input.texts.length; start += binding.limits.max_texts) {
    input.signal.throwIfAborted();
    const texts = input.texts.slice(start, start + binding.limits.max_texts);
    const execute = (operation: OperationMetadata) => observeDigestSearch({
      operation, observations: input.observations, signal: input.signal,
      execute: received => requestSearchVectors({
        root: input.root, binding, texts, maxTokens: input.maxTokens,
        operation, signal: input.signal,
        onMatchedResponseContext: received,
      }),
    });
    const batch = input.trace === undefined
      ? await execute(createChildContext(input.operation))
      : (await input.trace.run(async operation => ({
        value: await execute(operation), outcome: "ok",
      }), input.signal, input.traceName)).value;
    vectors.push(...batch);
  }
  return vectors;
}
