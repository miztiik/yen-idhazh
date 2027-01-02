/** Read declarations from the roster, without loading any judge's implementation. */
import { z } from "zod";
import { CouncilDateSchema, CouncilJudgeStatusSchema, JobNameSchema, SlugSchema } from "@idhazh/common-contracts";
import type { CouncilSelectedJudge, CouncilSelection } from "@idhazh/common-contracts";
import { resolveJudgeDeclarationPath } from "@idhazh/common-contracts/resolve-judge-declaration-path";
import { offsetDay, readCouncilJson } from "./council-invocation";

export const RosterSchema = z.strictObject({
  first_night: CouncilDateSchema.default("2026-09-19"),
  judge_names: z.array(SlugSchema.refine(name => JobNameSchema.safeParse(`prepare-${name}`).success && /^[a-z]/.test(name)))
    .refine(names => new Set(names).size === names.length).default([]),
  declaration_paths: z.record(SlugSchema, z.string()).optional(),
  repair_dates_a_night: z.int().min(0).max(4).default(1),
  repair_window_nights: z.int().min(1).max(30).default(7),
  shard_preamble_minutes: z.int().nonnegative().default(13),
  shard_timeout_minutes: z.int().min(1).max(350).default(200),
  shard_wrap_up_minutes: z.int().nonnegative().default(12),
  shards: z.int().min(1).max(8).default(4),
});
const DeclarationSchema = z.object({ lifecycle_status: CouncilJudgeStatusSchema, runs_model: z.boolean() });

export async function readCouncilRoster(configRoot: string) {
  const config = RosterSchema.parse(await readCouncilJson(configRoot, "llm_council.json"));
  const declarations = new Map(await Promise.all(config.judge_names.map(async name => {
    const path = resolveJudgeDeclarationPath(config, name);
    const raw = z.record(z.string(), z.unknown()).parse(await readCouncilJson(configRoot, path));
    return [name, { ...DeclarationSchema.parse(raw), raw }] as const;
  })));
  function declaration(name: string) {
    const found = declarations.get(name);
    if (found === undefined) throw new Error("Council judge is not registered");
    return found;
  }
  const active = config.judge_names.filter(name => declaration(name).lifecycle_status === "active");
  const shardSeconds = Math.max(0, config.shard_timeout_minutes - config.shard_preamble_minutes - config.shard_wrap_up_minutes) * 60;
  return { ...config, active, declaration, shardSeconds };
}
export type CouncilRoster = Awaited<ReturnType<typeof readCouncilRoster>>;

export function scheduledWindow(roster: CouncilRoster, anchor: string): string[] {
  if (anchor < roster.first_night) throw new Error("Council anchor predates its first night");
  const window = [anchor];
  for (let days = roster.repair_window_nights; days > 0; days--) {
    const day = offsetDay(anchor, -days);
    if (day >= roster.first_night) window.push(day);
  }
  return window;
}

export const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

type Scope = Pick<CouncilSelection, "mode" | "anchor_date" | "window">;

/** Does one judge's answer fit its committed declaration and the window it was offered? */
export function checkSelectedJudge(roster: CouncilRoster, selected: Scope, judge: CouncilSelectedJudge): void {
  const declared = roster.declaration(judge.tenant);
  if (judge.status !== declared.lifecycle_status || (judge.model !== null) !== declared.runs_model
    || judge.shards > roster.shards || judge.dates.some(day => !selected.window.includes(day))
    || (selected.mode === "scheduled"
      && judge.dates.filter(day => day !== selected.anchor_date).length > roster.repair_dates_a_night)) {
    throw new Error("Council selection differs from a committed judge declaration");
  }
}

export function checkSelectedRoster(roster: CouncilRoster, selected: CouncilSelection): void {
  if (selected.mode === "scheduled" && (!sameList(roster.active, selected.judges.map(judge => judge.tenant))
    || !sameList(scheduledWindow(roster, selected.anchor_date), selected.window))) {
    throw new Error("Council selection differs from the committed schedule");
  }
  for (const judge of selected.judges) checkSelectedJudge(roster, selected, judge);
}

export function selectManualNames(roster: CouncilRoster, raw: string | undefined): string[] {
  const names = z.array(SlugSchema).min(1).parse(JSON.parse(raw ?? "null"));
  if (new Set(names).size !== names.length || names.some(name => roster.declaration(name).lifecycle_status === "retired")) {
    throw new Error("Council manual selection includes a duplicate or retired judge");
  }
  return names;
}
