/** Which committed bounds and generation instruction govern the summary evaluation workflow? */
import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { z } from "zod";

export const WORKFLOW_SETTINGS_VERSION = "2026-12-23" as const;
export const DEFAULT_WORKFLOW_SETTINGS_PATH = "config/summary-evals/workflow.json" as const;

const PositiveInt = z.int().positive();

export const ContextIdentitySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);

export const RelativePosixPathSchema = z.string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
  .refine(value => {
    const normalized = posix.normalize(value);
    return (
      !value.startsWith("/")
      && !value.endsWith("/")
      && value !== "."
      && normalized === value
      && !value.split("/").some(part => part === "" || part === "." || part === "..")
    );
  }, "Expected a canonical relative POSIX path without parent traversal");

export const PromptFileSchema = RelativePosixPathSchema.refine(
  value => value.startsWith("prompts/") && value.endsWith(".txt"),
  "Prompt file must name a .txt file under prompts/",
);

export const NonblankTextSchema = z.string().refine(
  value => !/[\uD800-\uDFFF]/u.test(value) && /\S/u.test(value),
  "Text must be valid nonblank UTF-8",
);

export const LoggingSettingsSchema = z.strictObject({
  level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]),
  max_event_bytes: PositiveInt,
});
export type LoggingSettings = z.infer<typeof LoggingSettingsSchema>;

const FlagSchema = z.string().regex(/^--?[A-Za-z0-9][A-Za-z0-9-]*$/);

export const AuthoredWorkflowSettingsSchema = z.strictObject({
  version: z.literal(WORKFLOW_SETTINGS_VERSION),
  event_envelope_bytes: PositiveInt,
  max_input_bytes: PositiveInt,
  max_generation_request_bytes: PositiveInt,
  max_generation_response_bytes: PositiveInt,
  max_response_bytes: PositiveInt,
  control_max_bytes: PositiveInt,
  http_connect_timeout_ms: PositiveInt,
  poll_interval_ms: PositiveInt,
  pipeline_name: ContextIdentitySchema,
  task_name: ContextIdentitySchema,
  output_directory: RelativePosixPathSchema,
  generation_prompt_file: PromptFileSchema,
  native_shutdown_timeout_ms: PositiveInt,
  native_forced_stop_ms: PositiveInt,
  native_max_metadata_bytes: PositiveInt,
  native_quiet_flags: z.array(FlagSchema),
  native_logging: LoggingSettingsSchema,
  native_log_directory: RelativePosixPathSchema,
  host_startup_timeout_ms: PositiveInt,
  host_shutdown_timeout_ms: PositiveInt,
  host_stop_grace_ms: PositiveInt,
  host_forced_stop_ms: PositiveInt,
}).meta({
  version: WORKFLOW_SETTINGS_VERSION,
  readCompatibility: "current_only; resolve the prompt into unchanged workflow controls",
  changelog: [
    { version: WORKFLOW_SETTINGS_VERSION, change: "Read llama startup supervision from the serving listener map." },
    { version: "2026-11-07", change: "Name the generation instruction file." },
    { version: "2026-11-05", change: "Declare independent native workflow controls." },
  ],
});
export type AuthoredWorkflowSettings = z.infer<typeof AuthoredWorkflowSettingsSchema>;

export interface WorkflowSettings extends Omit<AuthoredWorkflowSettings, "version" | "generation_prompt_file"> {
  readonly generation_prompt_file: string;
  readonly generation_instruction: string;
}

export function loadPromptText(configRoot: string, promptFile: string): string {
  const validPromptFile = PromptFileSchema.parse(promptFile);
  const canonicalPromptsRoot = realpathSync(join(configRoot, "prompts"));
  const candidate = resolve(configRoot, validPromptFile);
  const canonicalTarget = realpathSync(candidate);
  const rel = relative(canonicalPromptsRoot, canonicalTarget);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Prompt file escaped config/prompts/");
  }
  const bytes = readFileSync(canonicalTarget);
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return NonblankTextSchema.parse(decoded);
}

export function loadWorkflowSettings(
  root: string,
  settingsPath = DEFAULT_WORKFLOW_SETTINGS_PATH,
): WorkflowSettings {
  let raw: unknown;
  try {
    const bytes = readFileSync(join(root, settingsPath));
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error("The committed manual workflow settings are invalid.");
  }
  const parsed = AuthoredWorkflowSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join(".") || "settings";
    throw new Error(`The committed manual workflow settings are invalid: ${field}.`);
  }
  let instruction: string;
  try {
    instruction = loadPromptText(join(root, "config"), parsed.data.generation_prompt_file);
  } catch {
    throw new Error("The committed manual workflow settings are invalid: generation_prompt_file.");
  }
  const { version: _version, ...controls } = parsed.data;
  return {
    ...controls,
    generation_instruction: instruction,
  };
}
