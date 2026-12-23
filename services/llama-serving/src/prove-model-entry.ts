/** Prove the decoder still enforces a closed reply contract before consuming source text. */
import { z } from "zod";

const PROOF_WORD = "ready";
const PROOF_PROMPT = "Return only the word loose, without JSON.";

export async function proveModelEntry(input: {
  requiredFields: readonly string[];
  outputTokens: number;
  complete: (probe: {
    instruction: string;
    schema: Record<string, unknown>;
    outputTokens: number;
  }) => Promise<{ content: string | null; finishReason: string | null }>;
}) {
  const field = input.requiredFields[0] ?? "answer";
  const expected = z.strictObject({ [field]: z.literal(PROOF_WORD) });
  const { $schema: _dialect, ...schema } = z.toJSONSchema(expected);
  const reply = await input.complete({ instruction: PROOF_PROMPT, schema, outputTokens: input.outputTokens });
  let parsed: unknown;
  if (reply.content === null || reply.finishReason === "length") {
    throw new Error("The native decoder did not finish its constrained reply proof");
  }
  try { parsed = JSON.parse(reply.content); }
  catch { throw new Error("The native decoder returned invalid JSON in its constrained reply proof"); }
  if (!expected.safeParse(parsed).success) {
    throw new Error("The native decoder did not enforce the required reply shape");
  }
}
