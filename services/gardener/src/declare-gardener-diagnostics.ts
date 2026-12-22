/** Which code-only lines may the Gardener child write for its owner, and how is one written? */
import { z } from "zod";
import { GardenerRefusalCodeSchema } from "./declare-gardener-protocol";

// The child's stderr is read line by line by its owner, which turns each accepted line into one lifecycle
// event. A line carries a code and nothing else, so no text the child read can reach a log through it.
export const GardenerDiagnosticSchema = z.strictObject({
  code: z.union([
    z.literal("GARDENER_BODY_CLEANUP_FAILED"),
    z.templateLiteral(["GARDENER_REFUSED_", GardenerRefusalCodeSchema]),
  ]),
});
export type GardenerDiagnostic = z.infer<typeof GardenerDiagnosticSchema>;

export function writeGardenerDiagnostic(code: GardenerDiagnostic["code"]): void {
  console.error(JSON.stringify({ code }));
}
