/** Which common private controls and readiness identity belong to one owned listener? */
import { PrivatePathSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { HonoServerSettingsSchema } from "./load-settings";
import { ServerRunSchema } from "./server-evidence";
export { PrivatePathSchema } from "@idhazh/common-contracts";
export { API_HEALTH_PATH, ApiReadySchema, enabledModules } from "./declare-api-identity";
export type { ApiReady, ApiReadiness } from "./declare-api-identity";

export const ApiHostStartupSchema = z.object({
  server: HonoServerSettingsSchema,
  run: ServerRunSchema,
  directory: PrivatePathSchema,
});
export type ApiHostStartup = z.infer<typeof ApiHostStartupSchema>;
