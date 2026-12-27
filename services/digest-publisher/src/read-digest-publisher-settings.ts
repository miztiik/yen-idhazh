/** Which checked-out settings bound native Digest base reads and delivery retries? */
import { z } from "zod";
import { PushRetrySchema } from "@idhazh/data-delivery";
import { selectHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PublisherTaskError } from "./capture-publisher-failure";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";

const SETTINGS_PATH = "config/digest-publisher.json";
const RETRY_PATH = "config/push-retry.json";
const LISTENER_PATH = "config/hono-server.json";
const CONTROL_PATHS = [SETTINGS_PATH, RETRY_PATH, LISTENER_PATH] as const;
// Bootstrap reads only these declarations, before their own budgets are known.
const CONTROL_FILE_BYTES = 1024 * 1024;
const SETTINGS_VERSION = "2026-12-19";

export const DigestPublisherSettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  base: z.strictObject({
    max_files: z.int().positive(),
    max_file_bytes: z.int().positive(),
    max_total_bytes: z.int().positive(),
  }).refine(base => base.max_file_bytes <= base.max_total_bytes, {
    path: ["max_file_bytes"], message: "Must not exceed the total byte limit",
  }),
  http: z.strictObject({
    max_request_bytes: z.int().positive(),
    max_response_bytes: z.int().positive(),
    body_timeout_ms: z.int().positive(),
  }),
}).meta({
  version: SETTINGS_VERSION,
  readCompatibility: "Read the current declaration from the trusted execution revision.",
  changelog: [{ version: SETTINGS_VERSION, change: "Bound named Digest base reads and private Publisher HTTP." }],
});

export type PublisherHttpSettings = z.infer<typeof DigestPublisherSettingsSchema>["http"];

async function readControl(checkout: PublisherBaseGit, path: typeof CONTROL_PATHS[number]): Promise<unknown> {
  const entry = await checkout.entry(path);
  if (entry === null) throw new Error(`Checked-out revision has no ${path} configuration`);
  const bytes = await checkout.read(entry);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export async function readPublisherPushRetry(checkout: PublisherBaseGit) {
  return PushRetrySchema.parse(await readControl(checkout, RETRY_PATH));
}

export async function loadDigestPublisherSettings(input: {
  repository: string;
  revision: string;
  control: PublisherBaseControl;
  listener?: boolean;
}) {
  const checkout = await PublisherBaseGit.fromCheckedOutCommit(
    input.repository, input.revision, input.control, {
      maxFiles: CONTROL_PATHS.length,
      maxFileBytes: CONTROL_FILE_BYTES,
      maxTotalBytes: CONTROL_PATHS.length * CONTROL_FILE_BYTES,
    },
  );
  const [settings, retry, server] = await Promise.all([
    readControl(checkout, SETTINGS_PATH).then(value => DigestPublisherSettingsSchema.parse(value)),
    readPublisherPushRetry(checkout),
    input.listener ? readControl(checkout, LISTENER_PATH).then(value => selectHonoSettings(value, "digest-publisher")) : undefined,
  ]);
  return {
    limits: {
      maxFiles: settings.base.max_files,
      maxFileBytes: settings.base.max_file_bytes,
      maxTotalBytes: settings.base.max_total_bytes,
    },
    retry,
    http: settings.http,
    server,
  };
}

export function publisherCommandBudgetMs(settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>) {
  const seconds = settings.retry.deadline_seconds.assemble ?? settings.retry.deadline_seconds.default;
  if (seconds === undefined) throw new PublisherTaskError("INPUT");
  return seconds * 1000;
}
