/** Which stored judge rows does each native judge ledger admit, by the rule Python reads them with? */
import { SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import type { SimilarityPairRow } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { admitSimilarityJudgeRow } from "@idhazh/common-contracts/similarity-judge/admit-row";
import {
  RETIRED_THRESHOLD_COLUMNS, SimilarityThresholdRowContract,
} from "@idhazh/common-contracts/similarity-judge/threshold-row";
import type { SimilarityThresholdRow } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import type { RowIdentity } from "@idhazh/common-contracts";
import type { LedgerAdmission } from "../declare-ledger-admission";

/** Python's `load_judge_stored`: a stored row is judged against the date, run and attempt its own file stored for it. */
const storedContext = ({ covers, run_id, attempt }: RowIdentity) =>
  ({ mode: "stored", date: covers, run_id, attempt }) as const;

/** And it refuses a file whose row names another date than the identity cells beside it. */
const datedByItsIdentity = (row: { date: string }, identity: RowIdentity) => row.date === identity.covers;

export const pairVerdictsAdmission: LedgerAdmission<SimilarityPairRow> = {
  contracts: [SimilarityPairRowContract],
  keepRecordedVersion: true,
  admitRow: (cells, identity) => admitSimilarityJudgeRow("pair-verdicts", cells, storedContext(identity)),
  rowBelongs: datedByItsIdentity,
};

/** The row's own admission drops the retired columns; naming them lets a file that still holds them be read. */
export const thresholdHistoryAdmission: LedgerAdmission<SimilarityThresholdRow> = {
  contracts: [SimilarityThresholdRowContract],
  migrate: { retired: RETIRED_THRESHOLD_COLUMNS },
  keepRecordedVersion: true,
  admitRow: (cells, identity) => admitSimilarityJudgeRow("threshold-history", cells, storedContext(identity)),
  rowBelongs: datedByItsIdentity,
};
