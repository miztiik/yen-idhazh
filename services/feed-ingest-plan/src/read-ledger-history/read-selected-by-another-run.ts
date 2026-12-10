/** Which article keys did another run select within the configured publication timeout? */
import { PlanRunRowContract, SelectedArticleRowContract } from "@idhazh/common-contracts";
import type { PlanRunRow, SelectedArticleRow } from "@idhazh/common-contracts";
import type { PlanInputs } from "../load-plan-inputs";
import type { StageLogger } from "../logging/structured-logger";
import { UtcInstantSchema } from "../utc-instant";
import { createPlannerHistoryCache, readPlannerDay } from "./read-planner-history";

const millisecondsPerHour = 3_600_000;

export async function readSelectedByAnotherRun(
  inputs: PlanInputs, now: string, runId: string, log?: StageLogger,
): Promise<Set<string>> {
  const hours = inputs.settings.inputs.selected_articles_publish_timeout_hours;
  if (hours === 0) return new Set();
  const cutoff = Date.parse(UtcInstantSchema.parse(now)) - hours * millisecondsPerHour;
  const days = [...new Set([new Date(cutoff).toISOString().slice(0, 10), now.slice(0, 10)])];
  const selectedCache = createPlannerHistoryCache<SelectedArticleRow>();
  const runsCache = createPlannerHistoryCache<PlanRunRow>();
  const [selected, runs] = await Promise.all([
    Promise.all(days.map(day => readPlannerDay(
      inputs.root, inputs.registrations.selected_articles, { day }, SelectedArticleRowContract, selectedCache, log,
    ))),
    Promise.all(days.map(day => readPlannerDay(
      inputs.root, inputs.registrations.plan_runs, { day }, PlanRunRowContract, runsCache, log,
    ))),
  ]);
  const heldRuns = new Set(runs.flatMap(day => day.rows)
    .filter(row => row.run_id !== runId && Date.parse(row.started_at) >= cutoff)
    .map(row => `${row.run_id}:${row.attempt}`));
  return new Set(selected.flatMap(day => day.rows)
    .filter(row => heldRuns.has(`${row.run_id}:${row.attempt}`))
    .map(row => row.url_key));
}
