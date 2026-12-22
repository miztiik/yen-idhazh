/** Which story-cluster observations survive when every accepted revision of a day is kept? */
import { settleAllStoryClusterRevisions, StoryClustersLedgerError } from "../story-clusters-ledger";
import { refuseForeignLedgerRows } from "./refuse-foreign-ledger-rows";
import { SettleRefused } from "./settle-refused";
import type { DeclaredKey, SettleStrategy } from "./settled-rows";

type Needed = Readonly<{ date: string; observation_revision: number }>;

/**
 * Every accepted `(date, observation_revision)` is kept, once, in ascending order, because a later observation does not
 * retract an earlier one. The same observation filed twice is one; two different ones at one revision refuse. This is the
 * ledger's own settlement, `settleAllStoryClusterRevisions`, and no work-unit ranking applies.
 */
export function storyClusterObservations<Row extends Needed>({ ledger }: DeclaredKey): SettleStrategy<Row> {
  return files => {
    refuseForeignLedgerRows(ledger, files);
    try {
      return { rows: settleAllStoryClusterRevisions(files), droppedCells: [], unreadablePreferences: [] };
    } catch (error) {
      if (error instanceof StoryClustersLedgerError) {
        throw new SettleRefused("conflicting-observations", ledger, [], { cause: error });
      }
      throw error;
    }
  };
}
