/** What must a compiled judge give the council for the venue to run its night? */
import type { CouncilCell, CouncilRunRecord, PreparedCellStartup, PreparedCosts } from "@idhazh/common-contracts";
import type { CouncilLedgerReader } from "@idhazh/ledger-file-writer";
import type { ServingBinding } from "@idhazh/llama-serving/binding";
import type { AdmittedReturn } from "../admit-council-artifacts";
import type { readPreparation } from "../council-preparation-files";
import type { LoadedTenant } from "../load-council-tenants";
import type { CouncilRoster } from "../read-council-roster";
import type { ReadyCouncilWorker } from "../record-council-judge-task";
import type { requestGuardrailsWorker } from "../request-guardrails-worker";
import type { sealCouncilBatch } from "../seal-council-delivery";
import type { ShardExit, ShardExport } from "../write-council-shard-bundle";

export type CouncilShardResult = { code: ShardExit; outcome: CouncilRunRecord["outcome"] };
export type CouncilSave = ReturnType<Awaited<ReturnType<typeof sealCouncilBatch>>["owner"]>["save"];
export type CouncilSettlementDay = {
  cell: CouncilCell; trial: boolean; returns: AdmittedReturn[];
  preparation: NonNullable<Awaited<ReturnType<typeof readPreparation>>>; preparationHash: string;
};

/** One admitted shard, and the venue's own checks a judge runs it under. */
export type CouncilShardRun = {
  root: string; cell: CouncilCell; trial: boolean; startup: PreparedCellStartup;
  signal: AbortSignal; servingBinding: ServingBinding; timing: { started: number; startedAt: string };
  assertModelOwnership: () => Promise<unknown>;
  /** Proves the delivered receipt again and then reads the prepared input; a changed byte is a witnessed mismatch. */
  guardInput: <Input>(read: () => Promise<Input>) => () => Promise<Input>;
  /** Rethrows a changed byte in the worker's returned files as a witnessed mismatch. */
  refuseOutput: (error: unknown) => never;
  supervise: <Reply extends PreparedCosts>(
    startup: PreparedCellStartup, checkPrepared: () => Promise<unknown>,
    exportReply: (reply: Reply, signal: AbortSignal) => Promise<ShardExport>,
  ) => (worker: ReadyCouncilWorker<Reply>) => Promise<CouncilShardResult>;
  /** Stands in for the Guardrails worker in tests; every other judge supervises its own. */
  request?: typeof requestGuardrailsWorker | undefined;
};

export type CouncilJudge<Worker extends string = string> = {
  id: string;
  worker: Worker;
  /** The first routing version that may name this worker. */
  routingVersion: string;
  /** The ledgers it commits. It also owns the rest of their families, which it reads. */
  ledgers: readonly string[];
  /** Loads its package and settings: which dates to judge, whether they fit a shard, and how to prepare one. */
  load: (input: { root: string; configRoot: string; roster: CouncilRoster; readLedger: CouncilLedgerReader }) =>
    Promise<Pick<LoadedTenant, "width" | "schedule" | "prepare" | "closePreparation" | "checkPlanningFit">>;
  /** Refuses prepared input that does not match the cell and its receipt. */
  checkInput: (root: string, cell: CouncilCell, trial: boolean, preparationSha256: string) => Promise<unknown>;
  shardFiles: (cell: CouncilCell, trial: boolean) => string[];
  runShard: (run: CouncilShardRun) => Promise<CouncilShardResult>;
  /** Opens one night's settlement; each judge decides what a day with no work still checks. */
  openSettlement: (input: { root: string; configRoot: string; readLedger: CouncilLedgerReader }) =>
    (day: CouncilSettlementDay, save: CouncilSave) => Promise<boolean>;
  /** The preparation and listener entrypoints the cold runtime check imports. */
  runtimeModules: readonly (() => Promise<unknown>)[];
};
