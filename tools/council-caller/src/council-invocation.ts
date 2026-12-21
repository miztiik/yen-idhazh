/** Bind Council commands to the workflow's UTC day, run, attempt and revision. */
import { z } from "zod";
import { CouncilDateSchema, CouncilInvocationSchema, CouncilSelectionSchema, RunIdSchema } from "@idhazh/common-contracts";
import type { CouncilSelection } from "@idhazh/common-contracts";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";

export const Decimal = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number);
export const utcDay = (instant = Date.now()) => new Date(instant).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
export const offsetDay = (day: string, days: number) => utcDay(Date.parse(day) + days * DAY_MS);
export const selectedDates = (selection: CouncilSelection) =>
  [...new Set(selection.judges.flatMap(judge => judge.dates))].sort().reverse();

export function identifyCouncilRun(platformRunId: string | undefined, now?: number): string {
  return RunIdSchema.parse(`${utcDay(now)}-${platformRunId}`);
}

export const councilText = (bytes: Uint8Array): string =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

export const readCouncilJson = async (root: string, path: string): Promise<unknown> =>
  JSON.parse(councilText(await readCouncilFile(root, path)));

export function councilInvocation(env: NodeJS.ProcessEnv) {
  const identity = CouncilInvocationSchema.parse({
    run_id: env.COUNCIL_RUN_ID,
    attempt: Decimal.parse(env.GITHUB_RUN_ATTEMPT ?? "1"),
    git_sha: env.COUNCIL_COMMIT ?? env.GITHUB_SHA,
  });
  if ((env.GITHUB_SHA !== undefined && env.GITHUB_SHA !== identity.git_sha)
    || (env.GITHUB_RUN_ID !== undefined && identity.run_id.slice(11) !== env.GITHUB_RUN_ID)
    || !CouncilDateSchema.safeParse(identity.run_id.slice(0, 10)).success) {
    throw new Error("Council invocation differs from workflow identity");
  }
  return identity;
}

export function readCouncilSelection(env: NodeJS.ProcessEnv, invocation: z.infer<typeof CouncilInvocationSchema>) {
  const selected = CouncilSelectionSchema.parse(JSON.parse(env.COUNCIL_SELECTION ?? "null"));
  if (selected.run_id !== invocation.run_id || selected.attempt !== invocation.attempt || selected.git_sha !== invocation.git_sha) {
    throw new Error("Council selection does not match this invocation");
  }
  return selected;
}

export function encodeCouncilSelection(selection: CouncilSelection): string {
  return JSON.stringify(selection, (key, value: unknown) =>
    key === "server_overrides" && typeof value === "object" && value !== null && Object.keys(value).length === 0
      ? undefined : value);
}
