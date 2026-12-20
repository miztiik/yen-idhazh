/** Which bounded child diagnostics may the Publisher supervisor forward? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { z } from "zod";
import { createPublisherSiteBudgetEvent, PublisherEventSchema } from "./create-publisher-event";
import { PublisherCorpusDropDiagnosticSchema, PublisherSiteBudgetDiagnosticSchema } from "./declare-publisher-diagnostics";

const processDiagnostic = z.strictObject({
  code: z.enum([
    "PUBLISHER_BODY_CLEANUP_FAILED", "PUBLISHER_TERMINAL_WRITE_FAILED",
    "PUBLISHER_SNAPSHOT_CLEANUP_FAILED", "PUBLISHER_SOURCE_CLEANUP_FAILED",
  ]),
});
const siteFailure = z.strictObject({
  code: z.enum(["PUBLISHER_SITE_BUILD_FAILED", "PUBLISHER_SITE_CHECK_FAILED"]),
  exit_code: z.int().refine(value => value !== 0),
});
const PublisherDiagnosticSchema = z.union([
  processDiagnostic, siteFailure, PublisherSiteBudgetDiagnosticSchema, PublisherCorpusDropDiagnosticSchema,
]);
type NativeDiagnosticData = z.infer<typeof PublisherEventSchema>["data"]
  | ReturnType<typeof createPublisherSiteBudgetEvent>["data"];

export function decodePublisherDiagnostic(
  raw: unknown, context: OperationMetadata,
): ApiDiagnostic<never, NativeDiagnosticData> {
  const parsed = PublisherDiagnosticSchema.safeParse(raw);
  if (parsed.success) {
    const data = parsed.data;
    if ("event" in data) {
      return {
        kind: "event",
        data: { phase: "module_failed", severity: "warning", code: `PUBLISHER_CORPUS_${data.code.toUpperCase()}` },
      };
    }
    if (data.code === "PUBLISHER_SITE_BUDGET_WARNING") {
      return {
        kind: "native_event",
        createEvent: () => createPublisherSiteBudgetEvent({ context, diagnostic: data }),
      };
    }
    return {
      kind: "event",
      data: {
        phase: "module_failed", code: data.code,
        severity: data.code === "PUBLISHER_SNAPSHOT_CLEANUP_FAILED"
          || data.code === "PUBLISHER_SOURCE_CLEANUP_FAILED" ? "warning" : "error",
        ...("exit_code" in data ? { exit_code: data.exit_code } : {}),
      },
    };
  }
  const event = PublisherEventSchema.safeParse(raw);
  return event.success ? { kind: "native_event", createEvent: () => event.data } : { kind: "invalid" };
}
