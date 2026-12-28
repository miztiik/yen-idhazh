/** How does the shared server code host the summary handler? */
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { createSummaryHandler, type SummaryHandlerOptions } from "./serve-http-api.js";

export function createSummaryApp(options: SummaryHandlerOptions): ApiApplication {
  return {
    // Keep Bun's pre-handler ceiling at the largest exact JS byte count; the handler owns admission.
    maxRequestBodyBytes: Number.MAX_SAFE_INTEGER,
    idleTimeoutMode: "bounded",
    fetch: createSummaryHandler(options),
    close: async () => {},
  };
}
