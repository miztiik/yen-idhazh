/** Expose registered ledger readers, writers and file identities. */
export { persistLedger } from "./persist-ledger";
export { recordDigestRunShards } from "./record-digest-run-shards";
export type { DigestRunShardManifest } from "./record-digest-run-shards";
export { writeAtomically } from "./atomic-file";
export { persistRawLedger } from "./persist-raw";
export { persistCompactLedger } from "./persist-compact";
export { PersistedLedgerFileSchema } from "./ledger-file-receipt";
export type {
  LedgerPeriod,
  LedgerRegistration,
  LedgerRowContract,
  LedgerSettings,
  PersistedLedgerFile,
  PersistLedgerInput,
  PersistLedgerResult,
  StoredLedgerRow,
} from "./ledger-types";
export { createFileId } from "./uuid/file-id";
export type { FileIdentity } from "./uuid/file-id";
export { createUnitId } from "./uuid/unit-id";
export { createUuidV5 } from "./uuid/name-id";
export type { UnitIdentity } from "./uuid/unit-id";
export { digestRows } from "./parquet/row-digest";
export type { LogicalField, LogicalType } from "./parquet/row-digest";
export { describeObjectSchema, appendIdentityColumns } from "./row-schema";
export { judgeLedgerContract, JUDGE_LEDGER_BRIDGE_VERSION, similarityJudgeLedgerContract } from "./judge-ledger-contract";
export { PlannerLedgerFileError, PlannerUnsupportedFormatError, readPlannerParquet, readStoredPlannerParquet } from "./read-planner-file";
export { isHistoricalPlannerFile } from "./judge-historical-planner-file";
export { validatePlannerFiles } from "./validate-planner-files";
export { initializeParquetWasm } from "./parquet/wasm-serializer";
export { countParquetRows } from "./parquet/count-footer-rows";
export { parseLedgerFilePath } from "./parse-ledger-file-path";
export type { LedgerFileLocation } from "./parse-ledger-file-path";
export { compactPathSegments } from "./ledger-paths";
export { decodeLedgerEnvelope, readLedgerParquetEnvelope } from "./parquet/read-ledger-envelope";
export {
  checkParquetFields, decodeParquetRows, decodeParquetTable, parquetHistoricalFieldMismatch, parquetFieldMismatch,
  readParquetFooter, readVerifiedParquetRows,
} from "./parquet/read-verified-table";
export { decodeLedgerJson, readVerifiedLedgerJson } from "./read-verified-ledger-json";
export { buildIdentityCells } from "./row-identity";
export { readPrivateRawDay, verifyPrivateRawFile } from "./read-private-raw-day";
export { isMissingLedgerPath, regularLedgerPath } from "./regular-ledger-path";
export { retainVerifiedLedgerFile } from "./retain-verified-ledger-file";
export { openCouncilLedgerReader } from "./read-council-ledger";
export type { CouncilLedgerReader, CouncilLedgerRow } from "./read-council-ledger";
export { CouncilLedgerEvidenceRefused, CouncilLedgerSourceMissing, CouncilLedgerSourceCorrupt } from "./council-ledger-source";
export type { CouncilLedgerSource } from "./council-ledger-source";
export {
  acceptedStoryClusterDays,
  compactLedgerStem,
  daysAscending,
  decodeVerifiedLedgerContainer,
  DigestDayObservationInputSchema,
  existingRegularLedgerFiles,
  loadVerifiedCompactIndexes,
  parseStoryClusterUtcDayMs,
  readAcceptedStoryClusters,
  readStoryClusterRevisions,
  readVerifiedRawDayContainers,
  recordStoryClustersObservation,
  settleAllStoryClusterRevisions,
  settleStoryClusterObservations,
  settleStoryClustersLifecycle,
  StoryClustersLedgerError,
} from "./story-clusters-ledger";
export type {
  DigestDayObservationInput,
  RecordStoryClustersInput,
  RecordStoryClustersResult,
  StoredVerifiedLedgerRow,
} from "./story-clusters-ledger";
export {
  rawDayDirectory, compactPeriodFile, regularPlannerPath, readPlannerDayFiles, readPlannerCompactFile,
} from "./read-planner-day-files";
export type { PlannerRawDayFiles } from "./read-planner-day-files";
export { LedgerFileDecodeError, LedgerHistoryReadError } from "./ledger-history-error";
export { readLedgerDay } from "./read-period";
export type { LedgerDay, NamedDayInput } from "./read-period";
export { readLedgerParquet } from "./read-parquet";
export type { LedgerRowProjectionContract, ReadLedgerFile } from "./read-parquet";
export { PublishedRowProjectionContract } from "./published-row";

/** Chunked compact period files, their read-back check and the compact index bytes. */
export { writeCompactLedgerFile } from "./write-compact-ledger-file";
export type { CompactChunk, WriteCompactLedgerFileInput, WrittenCompactLedgerFile } from "./write-compact-ledger-file";
export { CompactLedgerWriteError } from "./compact-ledger-write-error";
export type { CompactLedgerWriteRefusal } from "./compact-ledger-write-error";
export { verifyCompactLedgerFile } from "./verify-compact-ledger-file";
export type { CompactFileExpectation } from "./verify-compact-ledger-file";
export {
  MAX_ARROW_BYTES_PER_WRITE_CALL, MAX_CELLS_PER_WRITE_CALL, WASM32_MEMORY_BYTES, WASM_BYTES_PER_ARROW_BYTE,
  WASM_BYTES_PER_CELL,
} from "./parquet/wasm-write-limits";
export type { WriteLimits } from "./parquet/wasm-write-limits";
export { serializeCompactIndex } from "./serialize-compact-index";
export { CompactIndexError, parseCompactIndex, readCompactIndexFile } from "./read-compact-index";
export type { CompactIndexRefusal, ExpectedCompactIndex } from "./read-compact-index";

export { readStoredLedgerFile } from "./read-stored-ledger-file";
export type { ReadStoredLedgerFileInput, StoredLedgerFile } from "./read-stored-ledger-file";
export { admitStoredLedgerRow } from "./admit-stored-ledger-row";
export type { StoredRowAdmission } from "./admit-stored-ledger-row";
export { openStoredLedgerFile } from "./open-stored-ledger-file";
export type { OpenedStoredLedgerFile } from "./open-stored-ledger-file";
export { inspectStoredLedgerFile } from "./inspect-stored-ledger-file";
export type { InspectedLedgerFile, InspectStoredLedgerFileInput } from "./inspect-stored-ledger-file";
export { STORED_LEDGER_FILE_REFUSALS, StoredLedgerFileRefused } from "./stored-ledger-file-refused";
export type { StoredLedgerFileRefusal } from "./stored-ledger-file-refused";
export type { LedgerAdmission, LedgerMigration, LedgerMigrationFile } from "./declare-ledger-admission";
export { COUNCIL_RUN_RECORD_WRITTEN_VERSIONS, councilRunRecordsAdmission } from "./admission/council-run-records";
export { hostFingerprintAdmission } from "./admission/host-fingerprint";
export type { StoredHostRow } from "./admission/host-fingerprint";
export { HOST_MODEL_FIELDS, LEGACY_CPU_FIELDS } from "./settle/refuse-discarded-host-history";
export { itemHealthAdmission } from "./admission/item-health";
export { storyClustersAdmission } from "./admission/story-clusters";
export { summaryQualityEvalsAdmission } from "./admission/summary-quality-evals";
export { taskPerformanceAdmission } from "./admission/task-performance";
export { visualDesignAttemptsAdmission } from "./admission/visual-design-attempts";

// --- Ledger declarations: which key, settlement, year layout and contracts each raw-and-compact ledger declares ---
export { LEDGER_DECLARATIONS } from "./declare-ledger-settlement";
export { OTHER_GRAIN_LEDGERS } from "./ledger-declaration";
export type {
  DoorLedgerDeclaration, DoorLedgerName, LedgerDeclaration, LedgerDeclarations, PlannerLedgerDeclaration,
  RawAndCompactLedgerName, YearlyLayout,
} from "./ledger-declaration";
export { SETTLE_REFUSALS, SettleRefused } from "./settle/settle-refused";
export type { SettleRefusal } from "./settle/settle-refused";
export type {
  DroppedCellNotice, Preference, PreferenceVerdict, SettledRows, SettleOptions, SettleRule, SettleStrategy,
  StoredFiles, UnreadablePreferenceNotice,
} from "./settle/settled-rows";
export { keepLatestAttemptPerUnit } from "./settle/keep-latest-attempt-per-unit";
export { firstWinsByKey, preferByKey } from "./settle/settle-rows-by-key";

// --- One ledger period, from named sources to a verified compact file under a staging root ---
export { maintainLedgerPeriod } from "./maintenance/maintain-ledger-period";
export type { MaintainLedgerPeriodInput } from "./maintenance/maintain-ledger-period";
export { newestStampOf } from "./maintenance/read-named-file";
export { PERIOD_REFUSALS } from "./maintenance/period-maintenance-result";
export { MaintenanceRefusal } from "./maintenance-refusal";
export type {
  CompactPeriodName, MaintainedSource, PeriodMaintenanceResult, PeriodNotices, PeriodRefusal,
} from "./maintenance/period-maintenance-result";
export { MAINTENANCE_FAILURE_CODES, MAINTENANCE_STAGES, PeriodMaintenanceFailure } from "./maintenance/period-maintenance-failure";
export type { MaintenanceFailureCode, MaintenanceStage } from "./maintenance/period-maintenance-failure";
export { GITHUB_LARGE_FILE_BYTES } from "./maintenance/github-large-file-bytes";
export { compactTargetPath, STATE_DIRECTORY } from "./maintenance/name-period-sources";
export type { PackedFileFacts, UnionLayout, UnreadablePolicy } from "./ledger-declaration";

// --- One compact file written again without the rows of named days ---
export { rebuildWithoutDays } from "./maintenance/rebuild-without-days";
export type { RebuildWithoutDaysInput } from "./maintenance/rebuild-without-days";
