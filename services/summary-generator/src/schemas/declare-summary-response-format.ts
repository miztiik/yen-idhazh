/** Which response format makes the model's decoder enforce the summary contract? */
import { zodToJsonSchema } from "zod-to-json-schema";
import { SummaryFieldsSchema } from "./summary-result.schema.js";

// The native server reads only the schema body, so the draft dialect marker is dropped.
const { $schema: _dialect, ...schema } = zodToJsonSchema(SummaryFieldsSchema, {
  target: "jsonSchema7", $refStrategy: "none",
});

export const SUMMARY_RESPONSE_FORMAT = {
  type: "json_schema",
  json_schema: { name: "summary", strict: true, schema },
} as const;
