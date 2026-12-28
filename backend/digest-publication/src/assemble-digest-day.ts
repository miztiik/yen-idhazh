/** How is one admitted run assembled against an explicit digest-day base? */
import { z } from "zod";
import {
  DigestDaySchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import {
  DigestRunFragmentSchema,
} from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import {
  DateStampSchema, TimestampSchema, deriveUrlKey,
} from "../../../packages/common-contracts/src/schemas/primitives";
import { carryLeadHistory } from "./carry-lead-history";
import { foldDigestFragmentsIntoDay } from "./fold-digest-fragments-into-day";
import {
  createDigestRunFragment, prepareDigestRunItems,
} from "./prepare-digest-run-fragment";
import { projectDigestDayStoryFields } from "./project-digest-day-story-fields";
import {
  serializeDigestDay, serializeDigestRunFragment,
} from "./serialize-digest-artifacts";
import type {
  AssembleDigestDayInput, AssembleDigestDayResult,
} from "./digest-day-assembly.types";
import { writeDigestItemCharts } from "./write-digest-item-charts";
import { isSettledWorkerItem } from "./read-digest-worker-items";

type DigestRunFragment = z.infer<typeof DigestRunFragmentSchema>;

export type {
  AssembleDigestDayInput,
  AssembleDigestDayResult,
  DigestChartWrite,
  LegacyDeskBound,
  LegacyPlacementSettings,
  PreparedStoryFields,
} from "./digest-day-assembly.types";

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function fragmentSort(left: DigestRunFragment, right: DigestRunFragment): number {
  if (left.completed_at !== right.completed_at) return compareText(left.completed_at, right.completed_at);
  return compareText(left.run_id, right.run_id);
}

/** Rebuild one candidate against an explicit base day and bounded published URL set. */
export function assembleDigestDay(input: AssembleDigestDayInput): AssembleDigestDayResult {
  const { workers } = input;
  const date = DateStampSchema.parse(workers.selection.date);
  const completedAt = TimestampSchema.parse(input.completedAt);
  const runId = workers.runId;
  const high = input.bandThresholds.band_high_min;
  const medium = input.bandThresholds.band_medium_min;
  if (!Number.isFinite(high) || !Number.isFinite(medium) || medium >= high || high > 1 || medium < 0) {
    throw new Error("confidence thresholds are invalid");
  }

  const existingDay = input.existingDay == null ? null : DigestDaySchema.parse(input.existingDay);
  if (existingDay !== null && existingDay.date !== date) {
    throw new Error("base edition belongs to another digest date");
  }
  const acceptedFragments = input.acceptedFragments.map(value => DigestRunFragmentSchema.parse(value))
    .sort(fragmentSort);
  if (acceptedFragments.some(fragment => fragment.date !== date)) {
    throw new Error("accepted fragment belongs to another digest date");
  }

  const publishedKeys = new Set(input.publishedUrlKeys);
  if (existingDay !== null) {
    for (const item of existingDay.items) publishedKeys.add(deriveUrlKey(item.source_url));
  }
  const admitted = workers.items.filter(item => !publishedKeys.has(item.selected.url_key));
  const skipped = workers.items.length - admitted.length;
  const admittedIds = new Set(admitted.map(item => item.selected.item_id));
  const prepared = prepareDigestRunItems(workers, admittedIds, input);
  if (admitted.length === 0) {
    if (workers.items.some(item => !isSettledWorkerItem(item))) {
      throw new Error("cannot settle duplicate selection with unfinished worker output");
    }
    return {
      date,
      runId,
      itemsPlanned: workers.selection.articles.length,
      itemsPublished: 0,
      itemsSucceeded: 0,
      itemsFailed: 0,
      itemsSkipped: skipped,
      day: existingDay,
      dayJson: null,
      fragment: null,
      fragmentJson: null,
      chartWrites: [],
      changed: false,
    };
  }

  if (existingDay !== null && existingDay.items.some(item => item.updated_by_run !== null)) {
    throw new Error("cannot rebuild a corrected edition from its original fragments");
  }
  const fragment = createDigestRunFragment(workers, prepared, input, completedAt);
  const fragments = [...acceptedFragments, fragment].sort(fragmentSort);
  if (existingDay !== null && existingDay.runs.some(run => run.run_id === null)) {
    return {
      date,
      runId,
      itemsPlanned: workers.selection.articles.length,
      itemsPublished: 0,
      itemsSucceeded: admitted.length - prepared.failedItemIds.length,
      itemsFailed: prepared.failedItemIds.length,
      itemsSkipped: skipped,
      day: existingDay,
      dayJson: null,
      fragment,
      fragmentJson: serializeDigestRunFragment(fragment),
      chartWrites: [],
      changed: true,
    };
  }

  const day = carryLeadHistory(
    projectDigestDayStoryFields(foldDigestFragmentsIntoDay(date, fragments, input), input.projectedStoryFields),
    existingDay,
  );
  const generatedCurrentIds = new Set(prepared.items.map(item => item.item_id));
  const currentRunOrdinal = fragments.findIndex(item => item.run_id === runId) + 1;
  const newlyAssembledItems = day.items.filter(item =>
    generatedCurrentIds.has(item.item_id) && item.introduced_by_run === currentRunOrdinal);
  return {
    date,
    runId,
    itemsPlanned: workers.selection.articles.length,
    itemsPublished: prepared.items.length,
    itemsSucceeded: admitted.length - prepared.failedItemIds.length,
    itemsFailed: prepared.failedItemIds.length,
    itemsSkipped: skipped,
    day,
    dayJson: serializeDigestDay(day),
    fragment,
    fragmentJson: serializeDigestRunFragment(fragment),
    chartWrites: writeDigestItemCharts(date, admitted, newlyAssembledItems),
    changed: true,
  };
}
