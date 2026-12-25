/** Which bounded child diagnostics may the Publisher supervisor forward? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readDataDeliveryDiagnostic } from "@idhazh/data-delivery-api/diagnostic";
import type { DataDeliveryDiagnosticData } from "@idhazh/data-delivery-api/diagnostic";
import { readHostedMachineEvent } from "@idhazh/host-probes/hosted-events";
import type { HostedMachineEvent } from "@idhazh/host-probes/hosted-events";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { z } from "zod";
import { readStoryServiceEvent } from "../../cluster-stories/src/read-story-service-event";
import type { StoryServiceEvent } from "../../cluster-stories/src/read-story-service-event";
import { SearchEventSchema } from "../../text-encoder/src/create-search-event";
import type { SearchEvent } from "../../text-encoder/src/create-search-event";
import {
  createPublisherSiteBudgetEvent, createPublisherWarningEvent, PublisherEventSchema, PublisherSourceHealthEventSchema,
} from "./create-publisher-event";
import {
  PublisherCorpusDropDiagnosticSchema, PublisherSiteBudgetDiagnosticSchema, PublisherWarningDiagnosticSchema,
} from "./declare-publisher-diagnostics";

const WARNING_CODES: ReadonlySet<string> = new Set([
  "PUBLISHER_SNAPSHOT_CLEANUP_FAILED", "PUBLISHER_SOURCE_CLEANUP_FAILED",
  "PUBLISHER_WORK_EVIDENCE_REFUSED", "PUBLISHER_WORK_EVIDENCE_NOT_LANDED",
]);
const processDiagnostic = z.strictObject({
  code: z.enum([
    "PUBLISHER_BODY_CLEANUP_FAILED", "PUBLISHER_TERMINAL_WRITE_FAILED",
    "PUBLISHER_SNAPSHOT_CLEANUP_FAILED", "PUBLISHER_SOURCE_CLEANUP_FAILED",
    "PUBLISHER_WORK_EVIDENCE_REFUSED", "PUBLISHER_WORK_EVIDENCE_NOT_LANDED",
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
  | z.infer<typeof PublisherSourceHealthEventSchema>["data"]
  | ReturnType<typeof createPublisherSiteBudgetEvent>["data"]
  | ReturnType<typeof createPublisherWarningEvent>["data"]
  | HostedMachineEvent["data"] | StoryServiceEvent["data"] | SearchEvent["data"] | DataDeliveryDiagnosticData;

export function decodePublisherDiagnostic(
  raw: unknown, context: OperationMetadata,
): ApiDiagnostic<never, NativeDiagnosticData> {
  const warning = PublisherWarningDiagnosticSchema.safeParse(raw);
  if (warning.success) {
    return { kind: "native_event", createEvent: () => createPublisherWarningEvent({ context, diagnostic: warning.data }) };
  }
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
        severity: WARNING_CODES.has(data.code) ? "warning" : "error",
        ...("exit_code" in data ? { exit_code: data.exit_code } : {}),
      },
    };
  }
  const sourceHealth = PublisherSourceHealthEventSchema.safeParse(raw);
  if (sourceHealth.success) return { kind: "native_event", createEvent: () => sourceHealth.data };
  const event = PublisherEventSchema.safeParse(raw);
  if (event.success) return { kind: "native_event", createEvent: () => event.data };
  // The Publisher's own server runs the search, story, measurement and delivery servers, whose events arrive here.
  const hosted = readHostedMachineEvent(raw) ?? readStoryServiceEvent(raw) ?? SearchEventSchema.safeParse(raw).data;
  return hosted === undefined ? readDataDeliveryDiagnostic(raw) : { kind: "native_event", createEvent: () => hosted };
}
