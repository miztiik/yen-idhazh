// TEMPORARY diagnostic: print the raw native replies for the failing request and two decoder-enforced variants.
import { performance } from "node:perf_hooks";
import { loadGeneratorConfig } from "./src/config/load-generator-config.js";
import { loadModelRuntime } from "./src/config/load-model-runtime.js";
import { buildModelRequest } from "./src/services/model-request.service.js";
import { requestCompletion } from "./src/services/request-completion.service.js";

const selected = loadGeneratorConfig(process.env.CONFIG_ROOT);
const runtime = loadModelRuntime(process.env.CONFIG_ROOT);
const input = process.env.INPUT_TEXT ?? "";
const text = { type: "string", minLength: 1 };
const strict = (schema: Record<string, unknown>) => ({
  type: "json_schema", json_schema: { name: "summary", strict: true, schema },
});
const variants: Record<string, Record<string, unknown>> = {
  v1_json_object: { type: "json_object" },
  v2_schema_headline: strict({
    type: "object", additionalProperties: false, required: ["headline", "executive_summary", "key_points"],
    properties: { headline: text, executive_summary: text, key_points: { type: "array", items: text } },
  }),
  v3_schema_title: strict({
    type: "object", additionalProperties: false, required: ["title", "summary"],
    properties: { title: text, summary: text },
  }),
};
console.log(`DIAG_PROMPT ${JSON.stringify(selected.systemPrompt)}`);
for (const [name, format] of Object.entries(variants)) {
  const started = performance.now();
  try {
    const reply = await requestCompletion(
      runtime, buildModelRequest(runtime, selected.systemPrompt, input, format), selected.config,
    );
    console.log(`DIAG_REPLY ${JSON.stringify({ name, ms: Math.round(performance.now() - started), reply })}`);
  } catch (error) {
    console.log(`DIAG_ERROR ${JSON.stringify({ name, message: String(error) })}`);
  }
}
