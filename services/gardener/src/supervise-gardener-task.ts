/** Start one owned Gardener, verify exactly that process, submit one leased command and return its reply. */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { CloudEvent, GardenerEventData } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { EventAnnotation } from "@idhazh/serve-pipeline-apis/events";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import { captureGardenerFailure, GardenerStartupFailureSchema, GardenerTaskError } from "./capture-gardener-failure";
import { decodeGardenerDiagnostic } from "./decode-gardener-diagnostic";
import {
  GARDENER_ADMISSION_STATUSES, GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES, gardenerRefusalStatus,
  GardenerHealthSchema, GardenerRefusalSchema,
} from "./declare-gardener-protocol";
import type { GardenerCommandRoute, GardenerRefusal } from "./declare-gardener-protocol";
import type { GardenerServiceSettings } from "./read-gardener-service-settings";
import { GardenerListenerStartupSchema, readGardenerApiIdentity } from "./read-gardener-startup";
import type { GardenerStartupDraft } from "./read-gardener-startup";

async function readJson(response: Response, maximumBytes: number) {
  if (response.headers.get("cache-control") !== "no-store"
    || response.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
    || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
    await response.body?.cancel();
    throw new GardenerTaskError("GARDENER_RESPONSE_TRANSPORT");
  }
  return readOwnedResponse(response, maximumBytes);
}

/**
 * One command to one owned child. The reply is the route's `result` or a refusal; any other reply, or a status
 * that does not belong to it, is a failure of the task and not an answer. A POST command carries the JSON `body`; a
 * GET command carries none.
 */
export async function superviseGardenerTask<Result>(input: {
  root: string;
  startup: GardenerStartupDraft;
  settings: GardenerServiceSettings;
  route: GardenerCommandRoute;
  body?: unknown;
  result: z.ZodType<Result>;
  timeoutMs: number;
  // The code a request that outlives `timeoutMs` fails with. A caller that leaves it out has no name for it, so it
  // fails as any other thing nothing named.
  timedOutCode?: string;
  // Opt-in, for the owner whose run is a step on a runner that reads commands from a step's output: the lines
  // written beside each task event the child relays.
  annotateEvent?: (event: CloudEvent<GardenerEventData>) => EventAnnotation;
  signal: AbortSignal;
}): Promise<Result | GardenerRefusal> {
  const { root, settings, signal } = input;
  signal.throwIfAborted();
  const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
  const startup = GardenerListenerStartupSchema.parse({ ...input.startup, nonce: randomUUID(), lease });
  const route = GARDENER_ROUTES[input.route];
  if (route.method === "GET" && input.body !== undefined) throw new GardenerTaskError("INPUT");
  const encoded = route.method === "GET" ? undefined : JSON.stringify(input.body);
  if (encoded !== undefined && Buffer.byteLength(encoded) > settings.max_request_bytes) throw new GardenerTaskError("INPUT");
  const failure = captureGardenerFailure();
  const headers = {
    ...writeTraceContext(startup.run.context),
    [GARDENER_LEASE_HEADER]: lease,
    "Accept-Encoding": "identity",
  };
  return superviseApiTask({
    root, startup, signal, kind: "TYPESCRIPT_API", failure,
    serverEntry: fileURLToPath(new URL("./serve-gardener.ts", import.meta.url)),
    supervision: startup.server.supervision, maxControlBytes: settings.max_response_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: raw => decodeGardenerDiagnostic(raw, startup.run.context),
    ...(input.annotateEvent === undefined ? {} : { annotateEvent: input.annotateEvent }),
    async ready(message, pid, readySignal) {
      const refused = GardenerStartupFailureSchema.safeParse(message);
      if (refused.success) throw new GardenerTaskError(refused.data.code);
      const ready = await readApiReadiness({
        message, signal: readySignal, server: startup.server, kind: "TYPESCRIPT_API", failure,
        expected: readGardenerApiIdentity(startup, pid), context: startup.run.context,
      });
      const response = await fetch(new URL(GARDENER_ROUTES["get-gardener-health"].path, ready.origin), {
        signal: readySignal, redirect: "error", proxy: "", headers,
      });
      const health = GardenerHealthSchema.parse(await readJson(response, settings.max_response_bytes));
      if (response.status !== 200 || health.role !== startup.role || health.pid !== pid || health.command_accepted) {
        throw new GardenerTaskError("GARDENER_READY_IDENTITY");
      }
      return ready;
    },
    async request(origin, ownerSignal) {
      ownerSignal.throwIfAborted();
      const timeout = AbortSignal.timeout(input.timeoutMs);
      try {
        const response = await fetch(new URL(route.path, origin), {
          method: route.method, redirect: "error", proxy: "", timeout: false,
          signal: AbortSignal.any([ownerSignal, timeout]),
          ...(encoded === undefined ? { headers } : { headers: { ...headers, "Content-Type": "application/json" }, body: encoded }),
        });
        const json = await readJson(response, settings.max_response_bytes);
        const refusal = GardenerRefusalSchema.safeParse(json);
        if (refusal.success) {
          // A refusal's status is the one its code maps to; a request the child turned away at its door is INPUT with its own.
          const turnedAway = refusal.data.code === "INPUT" && (GARDENER_ADMISSION_STATUSES as readonly number[]).includes(response.status);
          if (response.status !== gardenerRefusalStatus(refusal.data.code) && !turnedAway) {
            throw new GardenerTaskError("GARDENER_RESPONSE_STATUS");
          }
          return refusal.data;
        }
        const result = input.result.safeParse(json);
        if (!result.success) throw new GardenerTaskError("GARDENER_RESPONSE_INVALID", result.error);
        if (response.status !== 200) throw new GardenerTaskError("GARDENER_RESPONSE_STATUS");
        return result.data;
      } catch (error) {
        // The request's own clock ran out, and nobody asked the owner to stop: the child is closed and the run says why.
        if (input.timedOutCode !== undefined && timeout.aborted && !ownerSignal.aborted) throw new GardenerTaskError(input.timedOutCode, error);
        throw error;
      }
    },
  });
}
