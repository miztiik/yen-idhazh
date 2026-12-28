/** Which native failures can a dispatched HTTP request report? */
import { z } from "zod";

export const FetchFailureSchema = z.enum([
  "http", "timeout", "unsafe-target", "dns", "network", "body-too-large", "redirect-loop",
]);
export type FetchFailure = z.infer<typeof FetchFailureSchema>;
