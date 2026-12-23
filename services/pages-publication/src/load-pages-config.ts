/** Which committed bounds and repository facts govern a publication decision? */
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";

export const PAGES_CONFIG_VERSION = "2026-12-23" as const;
export const PAGES_CONFIG_PATH = "config/pages-publication.json";

const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);
const EntryNameSchema = z.string().regex(/^[^/\\\r\n\t]+$/);

export const PagesConfigSchema = z.strictObject({
  version: z.literal(PAGES_CONFIG_VERSION),
  max_request_bytes: PositiveCountSchema.max(65536),
  max_response_bytes: PositiveCountSchema.max(65536),
  body_read_timeout_ms: TimeoutSchema,
  github_timeout_ms: TimeoutSchema,
  git_timeout_ms: TimeoutSchema,
  logging: z.strictObject({
    level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
    max_event_bytes: PositiveCountSchema.max(65536),
  }),
  ci_evidence: z.strictObject({
    workflow_file: z.string().regex(/^[A-Za-z0-9._-]+\.ya?ml$/),
    gates_job: z.string().min(1),
    deployment_environment: z.string().regex(/^[A-Za-z0-9._-]+$/),
  }),
  // Data and documentation that may change without new CI proof. Everything else is code, so removing
  // an entry only makes publication stricter. The corpus has its own fixed layout.
  data_only: z.strictObject({
    directories: z.array(EntryNameSchema),
    files: z.array(EntryNameSchema),
    partial_directories: z.record(EntryNameSchema, z.array(EntryNameSchema).min(1)),
  }),
}).meta({
  version: PAGES_CONFIG_VERSION,
  readCompatibility: "current_only; operational bounds live separately from config/hono-server.json",
  changelog: [{ version: PAGES_CONFIG_VERSION, change: "Declare publication evidence and data-only paths." }],
});
export type PagesConfig = z.infer<typeof PagesConfigSchema>;

export async function loadPagesConfig(path: string | URL): Promise<PagesConfig> {
  return PagesConfigSchema.parse(await Bun.file(path).json());
}
