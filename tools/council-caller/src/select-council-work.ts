/** Ask each selected Council judge to choose dates inside its committed window. */
import { z } from "zod";
import { COUNCIL_SELECTION_VERSION, CouncilDateSchema, CouncilSelectionSchema } from "@idhazh/common-contracts";
import type { CouncilInvocationSchema, CouncilSelectedJudge } from "@idhazh/common-contracts";
import { bindCouncilModel } from "./bind-council-model";
import { offsetDay, utcDay } from "./council-invocation";
import { loadCouncilTenants } from "./load-council-tenants";
import { readCouncilPlanningTimeout } from "./read-council-job-inputs";
import { checkSelectedRoster, scheduledWindow, selectManualNames } from "./read-council-roster";
import type { CouncilRoster } from "./read-council-roster";

export async function selectCouncilWork(input: {
  root: string; configRoot: string; roster: CouncilRoster; invocation: z.infer<typeof CouncilInvocationSchema>;
  mode: "manual" | "scheduled"; requestedDate?: string; requestedJudges?: string; tonight?: string;
  signal: AbortSignal;
}) {
  const { root, configRoot, roster, invocation, mode, requestedDate, requestedJudges, tonight, signal } = input;
  const manual = mode === "manual";
  if (!manual && (requestedDate || requestedJudges)) throw new Error("Scheduled planning does not take dispatch inputs");
  const anchor_date = CouncilDateSchema.parse(manual ? requestedDate : tonight ?? offsetDay(utcDay(), -1));
  const names = manual ? selectManualNames(roster, requestedJudges) : roster.active;
  const window = manual ? [anchor_date] : scheduledWindow(roster, anchor_date);
  const { hosts } = await loadCouncilTenants({ root, configRoot, roster, names });
  const models = await Promise.all(hosts.map(host => bindCouncilModel(root, configRoot, roster.declaration(host.name))));
  const judges: CouncilSelectedJudge[] = [];
  for (const [index, host] of hosts.entries()) {
    signal.throwIfAborted();
    const declaration = roster.declaration(host.name);
    const status = declaration.lifecycle_status;
    if (status === "retired") throw new Error("Retired Council judge cannot select work");
    const dates = manual ? [anchor_date] : await host.schedule({
      anchor_date, window,
      max_dates: roster.repair_dates_a_night + 1, max_older_dates: roster.repair_dates_a_night,
      shards: host.width, shard_seconds: roster.shardSeconds,
    });
    if (host.checkPlanningFit !== undefined) host.checkPlanningFit(dates.length, await readCouncilPlanningTimeout(configRoot));
    judges.push({ tenant: host.name, status, dates, shards: host.width, model: models[index]! });
  }
  const selection = CouncilSelectionSchema.parse({ ...invocation, version: COUNCIL_SELECTION_VERSION, mode, anchor_date, window, judges });
  checkSelectedRoster(roster, selection);
  return selection;
}
