/** Which compact and raw Top stories evidence belongs to this exact base day? */
import {
  SELECTION_RUN_ROW_VERSION, SelectedTopStoryRowReadContracts, SelectionRunRowSchema,
} from "@idhazh/common-contracts";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { materializeVerifiedLedgerDay } from "./materialize-verified-ledger-day";

const contracts = {
  "selected-top-stories": SelectedTopStoryRowReadContracts,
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
