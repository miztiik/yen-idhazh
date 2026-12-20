/** Which compact and raw Top stories evidence belongs to this exact base day? */
import {
  HistoricalSelectedTopStoryRowSchema, InitialSelectedTopStoryRowSchema,
  SELECTED_TOP_STORY_ROW_VERSION, SELECTION_RUN_ROW_VERSION,
  SelectedTopStoryRowSchema, SelectionRunRowSchema,
} from "../../../backend/digest-publication/src/top-stories-ledger-rows";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { materializeVerifiedLedgerDay } from "./materialize-verified-ledger-day";

const contracts = {
  "selected-top-stories": [
    { schema: SelectedTopStoryRowSchema, schemaVersion: SELECTED_TOP_STORY_ROW_VERSION },
    { schema: HistoricalSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
    { schema: InitialSelectedTopStoryRowSchema, schemaVersion: "2026-12-05" },
  ],
  "selection-runs": [{ schema: SelectionRunRowSchema, schemaVersion: SELECTION_RUN_ROW_VERSION }],
};
type Ledger = keyof typeof contracts;

export function materializeTopStoriesHistory(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
  ledger: Ledger;
}) {
  return materializeVerifiedLedgerDay<object>({
    ...input, prefix: ["top-stories", input.ledger], contract: contracts[input.ledger],
  });
}
