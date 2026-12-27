/** What does one state listener read from its job before it serves, and what does it report once ready? */
import { join } from "node:path";
import { z } from "zod";
import { SafePersistDataCommitterSchema } from "@idhazh/data-delivery";

export const STATE_READY_VERSION = "2026-12-27" as const;
// The tag's anchor commit carries the same identity as every other automated commit here.
export const COMMITTER_PATH = "config/data-delivery.json";

export const StateReadySchema = z.strictObject({
  event: z.literal("state_api_ready"),
  pid: z.int().positive(),
  port: z.int().positive().max(65535),
}).meta({
  version: STATE_READY_VERSION,
  readCompatibility: "current_only; the job that starts the listener reads it",
  changelog: [{ version: STATE_READY_VERSION, change: "Declare the ready line of the state snapshot listener." }],
});

const segment = "(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]{1,100}";
// The repository goes into an API address, so it is checked as an identity before it gets there.
const RepositorySchema = z.string().regex(new RegExp(`^${segment}/${segment}$`), "GITHUB_REPOSITORY is owner/name");

const EnvironmentSchema = z.object({
  GITHUB_REPOSITORY: RepositorySchema,
  GITHUB_TOKEN: z.string().min(1, "set GITHUB_TOKEN"),
});

export async function readStateStartup(root: string, env: Readonly<Record<string, string | undefined>>) {
  const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = EnvironmentSchema.parse(env);
  const committer = SafePersistDataCommitterSchema.parse(await Bun.file(join(root, COMMITTER_PATH)).json());
  return { repository, token, committer };
}
