/** Which compiled worker may handle the current, already verified Council cell? */
import { z } from "zod";
import { CouncilCellSchema, CouncilInvocationSchema, SelectedModelSchema, SlugSchema } from "@idhazh/common-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";

const ROUTING_VERSION = "2026-12-07";
const Workers = { "guardrails-api": GUARDRAILS_JUDGE_ID, "similarity-api": SIMILARITY_JUDGE_ID } as const;
const RoutingSchema = z.strictObject({
  version: z.enum(["2026-12-06", ROUTING_VERSION]),
  workers: z.record(SlugSchema, z.enum(["guardrails-api", "similarity-api"])),
}).meta({
  version: ROUTING_VERSION,
  changelog: [
    { version: ROUTING_VERSION, change: "Admit the compiled similarity judge." },
    { version: "2026-12-06", change: "Select compiled workers for admitted Council judges." },
  ],
  readCompatibility: "Previous maps admit only the original worker; absent judge entries select the existing Python worker.",
});

const CouncilRosterSchema = z.object({
  judge_names: z.array(SlugSchema).min(1),
  shards: z.int().positive(),
  shard_timeout_minutes: z.int().positive(),
  shard_preamble_minutes: z.int().nonnegative(),
  shard_wrap_up_minutes: z.int().nonnegative(),
});
const SelectionSchema = CouncilInvocationSchema.extend({
  version: z.literal("2026-11-30"),
  mode: z.enum(["manual", "scheduled"]),
  anchor_date: z.iso.date(),
  window: z.array(z.iso.date()),
  judges: z.array(z.strictObject({
    tenant: SlugSchema,
    status: z.enum(["active", "paused"]),
    dates: z.array(z.iso.date()),
    shards: z.int().positive(),
    model: SelectedModelSchema.nullable(),
  })),
});

const FromDecimal = z.string().regex(/^(0|[1-9]\d*)$/).transform(Number);
export const readCouncilJson = async (root: string, path: string): Promise<unknown> =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readCouncilFile(root, path)));

export function readCouncilSelection(env: NodeJS.ProcessEnv, invocation: z.infer<typeof CouncilInvocationSchema>) {
  const selected = SelectionSchema.parse(JSON.parse(env.COUNCIL_SELECTION ?? "null"));
  if (selected.run_id !== invocation.run_id || selected.attempt !== invocation.attempt || selected.git_sha !== invocation.git_sha) {
    throw new Error("Council selection does not match this invocation");
  }
  return selected;
}

export async function loadCouncilCell(root: string, env: NodeJS.ProcessEnv) {
  const cell = CouncilCellSchema.parse({
    run_id: env.COUNCIL_RUN_ID,
    attempt: FromDecimal.parse(env.GITHUB_RUN_ATTEMPT ?? "1"),
    git_sha: env.COUNCIL_COMMIT,
    judge_id: env.COUNCIL_TENANT,
    date: env.COUNCIL_DATE,
    shard: FromDecimal.parse(env.COUNCIL_SHARD),
    shards: FromDecimal.parse(env.COUNCIL_SHARDS),
  });
  const roster = CouncilRosterSchema.parse(await readCouncilJson(root, "config/llm_council.json"));
  const routing = RoutingSchema.parse(await readCouncilJson(root, "config/council-worker-routing.json"));
  const registered = new Set(roster.judge_names);
  for (const [judge, worker] of Object.entries(routing.workers)) {
    if (!registered.has(judge) || judge !== Workers[worker]
      || worker === "similarity-api" && routing.version !== ROUTING_VERSION) {
      throw new Error("Council routing names a worker outside its committed roster or capability");
    }
  }
  const selected = readCouncilSelection(env, cell);
  if ((env.GITHUB_SHA !== undefined && env.GITHUB_SHA !== cell.git_sha)
    || !selected.window.includes(selected.anchor_date)
    || new Set(selected.judges.map(judge => judge.tenant)).size !== selected.judges.length
    || selected.judges.some(judge => !registered.has(judge.tenant) || judge.shards > roster.shards
      || (selected.mode === "scheduled" ? judge.status !== "active"
        || judge.dates.some(date => !selected.window.includes(date))
        : judge.dates.length !== 1 || judge.dates[0] !== selected.anchor_date))) {
    throw new Error("Council selection does not match this invocation and roster");
  }
  const judge = selected.judges.find(judge => judge.tenant === cell.judge_id && judge.dates.includes(cell.date));
  if (!judge || judge.shards !== cell.shards || cell.shard >= cell.shards) {
    throw new Error("Council cell does not match selected work");
  }
  return {
    cell,
    judge,
    anchorDate: selected.anchor_date,
    worker: Object.hasOwn(routing.workers, cell.judge_id) ? routing.workers[cell.judge_id] : undefined,
    budgetMs: Math.max(0, roster.shard_timeout_minutes - roster.shard_preamble_minutes - roster.shard_wrap_up_minutes) * 60_000,
  };
}
