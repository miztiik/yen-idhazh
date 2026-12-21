/** Which workflow dispatch event and environment controls select one analysis run? */
import { z } from "zod";
import { NonblankUtf8Schema } from "./caller-settings.schema";

export const DISPATCH_INPUTS_VERSION = "2026-12-17" as const;

export const DispatchInputsPayloadSchema = z.strictObject({
  text: NonblankUtf8Schema,
  profile: z.string().optional(),
  feature_mode: z.string().optional(),
  classification_tasks: z.string().optional(),
});

export const ResolvedDispatchInputsSchema = z.strictObject({
  text: NonblankUtf8Schema,
  profile: z.enum(["sm", "md", "lg"]),
  feature_mode: z.enum(["default", "all"]),
  classification_tasks: z.string(),
}).meta({
  version: DISPATCH_INPUTS_VERSION,
  readCompatibility:
    "Workflow dispatch payloads carry inputs.text and optional inputs.classification_tasks.",
  changelog: [
    {
      version: DISPATCH_INPUTS_VERSION,
      change: "Declare strict workflow dispatch inputs and environment controls.",
    },
  ],
});

export type DispatchInputs = z.infer<typeof ResolvedDispatchInputsSchema>;

export function dispatchInputsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ResolvedDispatchInputsSchema, { io: "input" }) as Record<string, unknown>;
}

export function readDispatchInputs(
  event: unknown,
  environment: Record<string, string | undefined>,
): DispatchInputs {
  if (
    typeof event !== "object"
    || event === null
    || Array.isArray(event)
    || !("inputs" in event)
    || typeof event.inputs !== "object"
    || event.inputs === null
    || Array.isArray(event.inputs)
  ) {
    throw new Error("The dispatch inputs are invalid.");
  }
  const parsedPayload = DispatchInputsPayloadSchema.safeParse(event.inputs);
  if (!parsedPayload.success) {
    throw new Error("The dispatch inputs are invalid.");
  }
  const resolved = ResolvedDispatchInputsSchema.safeParse({
    text: parsedPayload.data.text,
    profile: environment.TEXT_ANALYSIS_PROFILE ?? "",
    feature_mode: environment.TEXT_ANALYSIS_FEATURE_MODE ?? "",
    classification_tasks: parsedPayload.data.classification_tasks ?? "",
  });
  if (!resolved.success) {
    throw new Error("The selected profile or feature mode is invalid.");
  }
  return resolved.data;
}
