/** What inputs and results form the native digest-day assembly interface? */
import type { DigestEmbeddings } from "./pack-digest-vectors";
import type { ReadDigestWorkerItemsResult } from "./read-digest-worker-items";
import {
  DigestDaySchema, DigestLeadSchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import { z } from "zod";

type DigestDay = z.infer<typeof DigestDaySchema>;
type DigestRunFragment = z.infer<typeof DigestRunFragmentSchema>;

export interface LegacyPlacementSettings {
  head_items: number;
  max_desk_in_head: number;
  head_no_repeat: number;
}

export interface LegacyDeskBound {
  floor: number;
  ceiling: number;
}

export interface PreparedStoryFields {
  same_story_as: string | null;
  also_covered_by: number | null;
  also_ran_earlier: readonly { date: string; item_id: string; source_name: string }[];
  newsrooms_previous_day: number | null;
  story_newsrooms: number | null;
}

export interface DigestChartWrite {
  path: string;
  bytes: Uint8Array;
}

export interface AssembleDigestDayInput {
  workers: ReadDigestWorkerItemsResult;
  completedAt: string;
  existingDay?: unknown | null;
  acceptedFragments: readonly unknown[];
  retainedFragment?: unknown | null;
  publishedUrlKeys: ReadonlySet<string>;
  sourceNames: Readonly<Record<string, string>>;
  verticalNames: Readonly<Record<string, string>>;
  legacyPlacement: LegacyPlacementSettings;
  deskBounds: Readonly<Record<string, LegacyDeskBound>>;
  bandThresholds: { band_high_min: number; band_medium_min: number };
  retentionWindowMonths: number;
  embeddings?: DigestEmbeddings | null;
  projectedStoryFields?: Readonly<Record<string, PreparedStoryFields>>;
  /** Today's leads as the selection returns them; assembly adds their history. */
  leads?: readonly z.input<typeof DigestLeadSchema>[];
}

export interface AssembleDigestDayResult {
  date: string;
  runId: string;
  itemsPlanned: number;
  itemsPublished: number;
  itemsSucceeded: number;
  itemsFailed: number;
  itemsSkipped: number;
  day: DigestDay | null;
  dayJson: string | null;
  fragment: DigestRunFragment | null;
  fragmentJson: string | null;
  chartWrites: readonly DigestChartWrite[];
  changed: boolean;
}
