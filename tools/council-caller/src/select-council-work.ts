/** Ask each selected Council judge to choose dates inside its committed window; one that cannot is reported, not refused. */
import { z } from "zod";
import {
  COUNCIL_OBSERVED_SELECTION_VERSION, CouncilDateSchema, CouncilSelectionSchema,
} from "@idhazh/common-contracts";
import type { CouncilInvocationSchema, CouncilSelectedJudge } from "@idhazh/common-contracts";
import { bindObservationToPreset, requireMatchingModelObservation, resolveModelObservation } from "@idhazh/llama-serving/model-observation";
import type { ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { bindCouncilModel, type SelectedCouncilModel } from "./bind-council-model";
import { containTenantFailure } from "./contain-tenant-failure";
import { offsetDay, utcDay } from "./council-invocation";
import { loadContainedTenants } from "./load-council-tenants";
import { readCouncilPlanningTimeout } from "./read-council-job-inputs";
import { checkSelectedJudge, checkSelectedRoster, scheduledWindow, selectManualNames } from "./read-council-roster";
import type { CouncilRoster } from "./read-council-roster";
import type { TenantFailure } from "./record-council-preparation";
import { utcStamp } from "./write-council-events";

export async function selectCouncilWork(input: {
  root: string; configRoot: string; roster: CouncilRoster; invocation: z.infer<typeof CouncilInvocationSchema>;
  mode: "manual" | "scheduled"; requestedDate?: string; requestedJudges?: string; tonight?: string;
  signal: AbortSignal;
  observe?: typeof resolveModelObservation;
}) {
  const { root, configRoot, roster, invocation, mode, requestedDate, requestedJudges, tonight, signal } = input;
  const manual = mode === "manual";
  if (!manual && (requestedDate || requestedJudges)) throw new Error("Scheduled planning does not take dispatch inputs");
  const anchor_date = CouncilDateSchema.parse(manual ? requestedDate : tonight ?? offsetDay(utcDay(), -1));
  const names = manual ? selectManualNames(roster, requestedJudges) : roster.active;
  const window = manual ? [anchor_date] : scheduledWindow(roster, anchor_date);
  const { hosts } = await loadContainedTenants({ root, configRoot, roster, names });
  const observations = new Map<string, ModelObservation | { error: unknown }>();
  const planningMinutes = hosts.some(host => host.failure === undefined && host.checkPlanningFit !== undefined)
    ? await readCouncilPlanningTimeout(configRoot) : 0;
  const judges: CouncilSelectedJudge[] = [];
  const failures: TenantFailure[] = [];
  for (const host of hosts) {
    signal.throwIfAborted();
    const status = roster.declaration(host.name).lifecycle_status;
    if (status === "retired") throw new Error("Retired Council judge cannot select work");
    const bound = await bindCouncilModel(configRoot, roster.declaration(host.name));
    let model: SelectedCouncilModel | null = bound === null ? null : { ...bound.selected, model_observation: null };
    const answer = (dates: string[]) => ({ tenant: host.name, status, dates, shards: host.width, model });
    const started_at = utcStamp();
    const began = performance.now();
    let error = host.failure;
    let dates = [anchor_date];
    if (host.failure === undefined) {
      try {
        const chosen = manual ? [anchor_date] : await host.schedule({
          anchor_date, window,
          max_dates: roster.repair_dates_a_night + 1, max_older_dates: roster.repair_dates_a_night,
          shards: host.width, shard_seconds: roster.shardSeconds,
        });
        host.checkPlanningFit?.(chosen.length, planningMinutes);
        checkSelectedJudge(roster, { mode, anchor_date, window }, answer(chosen));
        if (bound !== null && chosen.length > 0) {
          const { preset, selected } = bound;
          const { settings } = preset;
          const key = JSON.stringify([settings.assets.model_hub_origin, preset.files]);
          let found = observations.get(key);
          if (found === undefined) {
            try {
              found = requireMatchingModelObservation(preset,
                await (input.observe ?? resolveModelObservation)({ preset, settings, signal }));
            } catch (error) { found = { error }; }
            observations.set(key, found);
          }
          if ("error" in found) throw found.error;
          model = { ...selected, model_observation: bindObservationToPreset(preset, found) };
        }
        dates = chosen;
      } catch (cause) {
        signal.throwIfAborted();
        error = containTenantFailure(cause);
      }
    }
    // The anchor date stays on offer only so the failure has a judge and a day to be filed under.
    if (error !== undefined) failures.push({ tenant: host.name, error, started_at, seconds_spent: (performance.now() - began) / 1_000 });
    judges.push(answer(dates));
  }
  const selection = CouncilSelectionSchema.parse({
    ...invocation, version: COUNCIL_OBSERVED_SELECTION_VERSION, mode, anchor_date, window, judges,
  });
  checkSelectedRoster(roster, selection);
  return { selection, failures };
}
