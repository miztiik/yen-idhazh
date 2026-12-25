/** Which native module and process does one owned listener actually serve? */
import { z } from "zod";

export const ApiGroupSchema = z.enum([
  "planning", "machine", "delivery", "top-stories", "digest-publisher", "guardrails", "corpus",
  "similarity-judge", "text-encoder", "faithfulness-scorer", "search-encoder", "gardener", "llama-serving",
  "pages-publication", "live-telemetry", "track-topics",
]);
export type ApiGroup = z.infer<typeof ApiGroupSchema>;
export const ApiReadySchema = z.strictObject({
  event: z.literal("typescript_api_ready"),
  nonce: z.uuid(),
  pid: z.int().positive(),
  port: z.int().positive().max(65535),
  group: ApiGroupSchema,
  modules: z.array(ApiGroupSchema).length(1),
  enabled: z.boolean(),
}).refine(value => value.modules[0] === value.group, {
  path: ["modules"], message: "Readiness must identify only the selected native module",
}).meta({
  version: "2026-12-23T23:00",
  readCompatibility: "current_only; private readiness identifies one native server module",
  changelog: [
    { version: "2026-12-23T23:00", change: "Admit the job-local track-topics listener." },
    { version: "2026-12-23T15:30", change: "Admit the job-local live telemetry listener." },
    { version: "2026-12-23T13:00", change: "Admit the job-local pages publication listener." },
    { version: "2026-12-23", change: "Admit the job-local llama serving listener." },
    { version: "2026-12-21", change: "Admit the job-local gardener listener." },
    { version: "2026-12-19", change: "Rename Top stories and admit the digest publisher listener." },
    { version: "2026-12-17", change: "Admit the local search encoder listener." },
    { version: "2026-12-16", change: "Admit the local faithfulness scoring listener." },
  ],
});
export type ApiReady = z.infer<typeof ApiReadySchema>;
export type ApiReadiness = { origin: string; identity: ApiReady };

export function enabledModules(group: ApiGroup): ApiReady["modules"] {
  return [ApiGroupSchema.parse(group)];
}

// This fixed route identifies the listener, not any native module's health.
export const API_HEALTH_PATH = "/api/2026-11-05/get-api-health";
