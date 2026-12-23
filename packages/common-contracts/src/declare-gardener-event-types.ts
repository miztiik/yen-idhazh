/** Which CloudEvents type carries each Gardener event, and which data schema reads it? */
import type { z } from "zod";
import type { CloudEvent } from "./schemas/cloud-event.schema";
import {
  DownloadOverBudgetDataSchema, ExpiredYearsChosenDataSchema, LedgerFaultMetDataSchema, PeriodRefusedDataSchema,
  PeriodsChosenDataSchema, RawFileSkippedDataSchema,
} from "./schemas/gardener-compaction-events.schema";
import {
  ListEndMissingDataSchema, MemberOutOfOrderDataSchema, PageCountChangedDataSchema, PageOutOfOrderDataSchema,
  WindowChosenDataSchema,
} from "./schemas/gardener-collection-events.schema";
import { ShardOverDownloadBudgetDataSchema } from "./schemas/gardener-shard-budget-events.schema";
import { ShardPublishedDataSchema } from "./schemas/gardener-shard-events.schema";
import { TaskFinishedDataSchema, TaskPlannedDataSchema } from "./schemas/gardener-task-events.schema";

// The `type` strings are the wire protocol: `gardener_` plus the snake_case of the event's name. The table
// is closed, so a line whose type is not a value here is not a Gardener event.
export const GARDENER_EVENT_TYPES = {
  TaskPlanned: "gardener_task_planned",
  PeriodsChosen: "gardener_periods_chosen",
  TaskFinished: "gardener_task_finished",
  ShardPublished: "gardener_shard_published",
  ShardOverDownloadBudget: "gardener_shard_over_download_budget",
  WindowChosen: "gardener_window_chosen",
  MemberOutOfOrder: "gardener_member_out_of_order",
  PageOutOfOrder: "gardener_page_out_of_order",
  PageCountChanged: "gardener_page_count_changed",
  ListEndMissing: "gardener_list_end_missing",
  ExpiredYearsChosen: "gardener_expired_years_chosen",
  PeriodRefused: "gardener_period_refused",
  DownloadOverBudget: "gardener_download_over_budget",
  LedgerFaultMet: "gardener_ledger_fault_met",
  RawFileSkipped: "gardener_raw_file_skipped",
} as const;
export type GardenerEventName = keyof typeof GARDENER_EVENT_TYPES;
export type GardenerEventType = (typeof GARDENER_EVENT_TYPES)[GardenerEventName];

// Total over the table above: an event without a data schema, or a schema without a type, does not compile.
export const GARDENER_EVENT_DATA_SCHEMAS = {
  TaskPlanned: TaskPlannedDataSchema,
  PeriodsChosen: PeriodsChosenDataSchema,
  TaskFinished: TaskFinishedDataSchema,
  ShardPublished: ShardPublishedDataSchema,
  ShardOverDownloadBudget: ShardOverDownloadBudgetDataSchema,
  WindowChosen: WindowChosenDataSchema,
  MemberOutOfOrder: MemberOutOfOrderDataSchema,
  PageOutOfOrder: PageOutOfOrderDataSchema,
  PageCountChanged: PageCountChangedDataSchema,
  ListEndMissing: ListEndMissingDataSchema,
  ExpiredYearsChosen: ExpiredYearsChosenDataSchema,
  PeriodRefused: PeriodRefusedDataSchema,
  DownloadOverBudget: DownloadOverBudgetDataSchema,
  LedgerFaultMet: LedgerFaultMetDataSchema,
  RawFileSkipped: RawFileSkippedDataSchema,
} as const satisfies Record<GardenerEventName, z.ZodType>;

export type GardenerEventData<Name extends GardenerEventName = GardenerEventName> =
  z.output<(typeof GARDENER_EVENT_DATA_SCHEMAS)[Name]>;

// One member per event, told apart by its CloudEvents `type`.
export type GardenerCloudEvent = {
  [Name in GardenerEventName]: CloudEvent<GardenerEventData<Name>> & { type: (typeof GARDENER_EVENT_TYPES)[Name] };
}[GardenerEventName];
