/** What verified input and bounded ledger access may the Council give Similarity settlement? */
import type { CouncilCell } from "@idhazh/common-contracts";
import type { CouncilLedgerReader, LedgerRowContract } from "@idhazh/ledger-file-writer";
import type { DrawAttempt } from "./declare-similarity-preparation";
import type { PAIR_LEDGER, THRESHOLD_LEDGER } from "./declare-similarity-history";
import type { TREE_VERDICTS_LEDGER } from "./prepare-tree-cases";
import type { METRICS_LEDGER } from "./settle-tree-verdicts";

export type SimilaritySettlementLedger =
  typeof PAIR_LEDGER | typeof THRESHOLD_LEDGER | typeof TREE_VERDICTS_LEDGER | typeof METRICS_LEDGER;
export type SimilarityInputDays = { ledger: SimilaritySettlementLedger; dates: readonly string[]; rawOnly?: true };
type LedgerReadOptions = {
  rawOnly?: boolean;
  /** Use compact precedence, but do not open unindexed raw days. */
  packedOnly?: boolean;
  /** Choose the latest raw write of each exact attempt, otherwise the same attempt in compact storage. */
  exactAttempts?: readonly DrawAttempt[];
};
export type SimilaritySettlementReader = (
  ledger: string, dates: readonly string[], options?: LedgerReadOptions,
) => ReturnType<CouncilLedgerReader>;

export type SimilaritySettlementInput = {
  cell: CouncilCell;
  trial: boolean;
  preparationHash: string;
  preparationReceiptBytes?: Buffer;
  /** Keys are the unchanged receipt paths, relative to the canonical invocation. */
  preparedFiles: ReadonlyMap<string, Buffer>;
  shards: readonly {
    cell: CouncilCell;
    files: ReadonlyMap<string, Buffer>;
    outcome: "completed" | "nothing_to_do" | "stopped_on_deadline";
  }[];
  save<T extends object>(ledger: SimilaritySettlementLedger, contract: LedgerRowContract<T>, rows: readonly T[],
    producer: string): Promise<boolean>;
};
