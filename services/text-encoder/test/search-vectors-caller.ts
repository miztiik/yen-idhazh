/** Exercise the client against the encoder supervised by the enclosing test. */
import { createRootContext } from "@idhazh/common-contracts";
import { SEARCH_BINDING_VARIABLE, SearchBindingSchema, SearchSettingsSchema } from "../src/declare-search-contracts";
import { requestSearchVectors, SearchVectorsUnavailable } from "../src/request-search-vectors";

const binding = SearchBindingSchema.parse(JSON.parse(process.env[SEARCH_BINDING_VARIABLE] ?? "null"));
const request = {
  root: process.cwd(), binding, texts: ["Solar capacity rose to a record."],
  maxTokens: binding.limits.max_tokens, operation: createRootContext(), signal: new AbortController().signal,
};
const vectors = await requestSearchVectors(request);
let identityRefused = false;
try {
  await requestSearchVectors({
    ...request, binding: { ...binding, encoder: { ...binding.encoder, weights_sha256: "0".repeat(64) } },
  });
} catch (error) {
  identityRefused = error instanceof Error && error.message === "Search encoder binding disagrees with committed settings";
}
let skippedReported = false;
try {
  await requestSearchVectors({ ...request, texts: [""] });
} catch (error) {
  skippedReported = error instanceof SearchVectorsUnavailable && error.message.includes("EMPTY_TEXT");
}
// A text past the process's cap is cut by the client and encoded, not skipped.
const { max_text_chars: limit } = SearchSettingsSchema.parse(await Bun.file("config/text-encoder/search-settings.json").json());
const sentence = "Solar capacity rose to a record. ";
const [cutVector] = await requestSearchVectors({ ...request, texts: [sentence.repeat(Math.ceil(limit / sentence.length) + 1)] });
const controller = new AbortController();
controller.abort(new Error("cancelled"));
let cancelled = false;
try {
  await requestSearchVectors({ ...request, signal: controller.signal });
} catch (error) {
  cancelled = error instanceof Error && error.message === "cancelled";
}
console.log(JSON.stringify({
  count: vectors.length, width: vectors[0]?.length, identityRefused, skippedReported, cutWidth: cutVector?.length, cancelled,
}));
