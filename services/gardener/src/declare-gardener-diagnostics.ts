/** Which code-only lines may the Gardener child write for its owner, and how is one written? */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { GardenerRefusalCodeSchema } from "./declare-gardener-protocol";

// What can go wrong while a task is measured, in closed words. Measuring never changes the task's reply or the run's
// exit status, so each is a warning the owner logs and no more.
export const GARDENER_MEASUREMENT_DIAGNOSTICS = [
  // Measuring could not be completed: a reading, or all of this run's evidence, was not kept.
  "GARDENER_MEASURE_FAILED",
  // The opening fingerprint failed: the task readings link to no host capture.
  "GARDENER_FINGERPRINT_FAILED",
  // The process could not be profiled: the task reading has no CPU or memory cells.
  "GARDENER_PROFILE_FAILED",
  // A verified file could not be kept where it lands, or a placed one could not be removed.
  "GARDENER_RETAIN_FAILED",
] as const;

// The child's stderr is read line by line by its owner, which turns each accepted line into one lifecycle
// event. A line carries a code and nothing else, so no text the child read can reach a log through it.
export const GardenerDiagnosticSchema = z.strictObject({
  code: z.union([
    z.literal("GARDENER_BODY_CLEANUP_FAILED"),
    z.enum(GARDENER_MEASUREMENT_DIAGNOSTICS),
    z.templateLiteral(["GARDENER_REFUSED_", GardenerRefusalCodeSchema]),
  ]),
});
export type GardenerDiagnostic = z.infer<typeof GardenerDiagnosticSchema>;

export function writeGardenerDiagnostic(code: GardenerDiagnostic["code"]): void {
  writeEventLine({ code });
}
