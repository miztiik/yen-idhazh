/** What Parquet column shape does the site publish for each ledger? */
import {
  CANARY_RUN_VERSION, CANARY_VERDICT_VERSION, COUNCIL_RUN_RECORD_VERSION,
  ROW_IDENTITY_COLUMN_VERSIONS, SIMILARITY_HOLDOUT_PAIR_VERSION,
  STORY_CLUSTERS_ROW_VERSION, STORY_GROUPING_ROW_VERSION, TASK_PERFORMANCE_VERSION,
  CanaryRunRowSchema, CanaryVerdictRowSchema, CollectionPruneRowContract, CouncilRunRecordSchema,
  CounterfactualScoreRowContract, EvalRowContract, FeedHealthRowContract, FeedRetirementRowContract,
  HostFingerprintRowContract, ItemHealthRowContract, LiveTelemetryRunRowContract, PagesPublicationRowContract,
  SeenRowContract, SelectedTopStoryRowContract, SelectionRunRowContract,
  SimilarityHoldoutPairSchema, StoryClustersRowSchema, StoryGroupingRowSchema, StrictPublishedRowContract,
  TaskPerformanceRawContracts, TopicMetricsRowContract, TopicQualityRowContract, TopicTreeCasesRowContract,
  TopicTreeCasesRowReadContracts, TopicTreeVerdictsRowContract, TreeSettingTrialsRowContract, VisualAttemptRowContract,
  VisualPruneRowContract, corpusReceiptContract, runShardsContract,
} from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema, type LogicalField, type LogicalType } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { SimilarityThresholdStoredRowContract } from "@idhazh/common-contracts/similarity-judge/threshold-row";

export type PublishedType = {
  kind: "scalar" | "list" | "struct";
  nullable: boolean;
  columnType: boolean;
  scalar?: "string" | "int64" | "float64" | "bool";
  itemNullable?: boolean;
  itemType?: PublishedType;
  fields?: readonly PublishedField[];
};
export type PublishedField = { name: string; nullable: boolean; type: PublishedType };
export type PublishedContract = { schemaVersion: string; fields: readonly PublishedField[] };
type ContractSource = { schema: z.ZodType; schemaVersion: string };

const ledgerContracts: Readonly<Record<string, ContractSource>> = {
  "canary-runs": { schema: CanaryRunRowSchema, schemaVersion: CANARY_RUN_VERSION },
  "canary-verdicts": { schema: CanaryVerdictRowSchema, schemaVersion: CANARY_VERDICT_VERSION },
  "council-run-records": { schema: CouncilRunRecordSchema, schemaVersion: COUNCIL_RUN_RECORD_VERSION },
  "counterfactual-scores": CounterfactualScoreRowContract,
  "feed-health": FeedHealthRowContract,
  "feed-retirements": FeedRetirementRowContract,
  gardener: CollectionPruneRowContract,
  "harvest-corpus-runs": corpusReceiptContract,
  "holdout-pairs": { schema: SimilarityHoldoutPairSchema, schemaVersion: SIMILARITY_HOLDOUT_PAIR_VERSION },
  "host-fingerprint": HostFingerprintRowContract,
  "item-health": ItemHealthRowContract,
  "live-telemetry-runs": LiveTelemetryRunRowContract,
  "pages-publications": PagesPublicationRowContract,
  "pair-verdicts": SimilarityPairRowContract,
  published: StrictPublishedRowContract,
  "run-shards": runShardsContract,
  seen: SeenRowContract,
  "selected-top-stories": SelectedTopStoryRowContract,
  "selection-runs": SelectionRunRowContract,
  "story-clusters": { schema: StoryClustersRowSchema, schemaVersion: STORY_CLUSTERS_ROW_VERSION },
  "story-grouping": { schema: StoryGroupingRowSchema, schemaVersion: STORY_GROUPING_ROW_VERSION },
  "summary-quality-evals": EvalRowContract,
  "threshold-history": SimilarityThresholdStoredRowContract,
  "topic-metrics": TopicMetricsRowContract,
  "topic-quality": TopicQualityRowContract,
  "topic-tree-cases": TopicTreeCasesRowContract,
  "topic-tree-verdicts": TopicTreeVerdictsRowContract,
  "tree-setting-trials": TreeSettingTrialsRowContract,
  "visual-design-attempts": VisualAttemptRowContract,
  "visual-prunes": VisualPruneRowContract,
};

export function typeToLogical(type: PublishedType): LogicalType {
  if (type.kind === "scalar") {
    if (!type.scalar) throw new TypeError("Published ledger scalar type is missing its scalar kind");
    return { kind: "scalar", scalar: type.scalar, nullable: type.nullable };
  }
  if (type.kind === "list") {
    if (!type.itemType) throw new TypeError("Published ledger list type is missing its item type");
    return {
      kind: "list",
      nullable: type.nullable,
      itemNullable: type.itemNullable ?? false,
      itemType: typeToLogical(type.itemType),
    };
  }
  if (!type.fields) throw new TypeError("Published ledger struct type is missing its fields");
  return {
    kind: "struct",
    nullable: type.nullable,
    fields: fieldsToLogical(type.fields),
  };
}

export function fieldsToLogical(fields: readonly PublishedField[]): LogicalField[] {
  return fields.map((field) => ({
    name: field.name,
    nullable: field.nullable,
    type: typeToLogical(field.type),
  }));
}

function publishedTypeForLogical(type: LogicalType): PublishedType {
  if (type.kind === "scalar") {
    if (!type.scalar) throw new TypeError("Native ledger scalar type is missing its scalar kind");
    return { kind: "scalar", nullable: type.nullable, columnType: true, scalar: type.scalar };
  }
  if (type.kind === "list") {
    if (!type.itemType) throw new TypeError("Native ledger list type is missing its item type");
    return {
      kind: "list",
      nullable: type.nullable,
      columnType: true,
      itemNullable: type.itemNullable ?? false,
      itemType: publishedTypeForLogical(type.itemType),
    };
  }
  if (!type.fields) throw new TypeError("Native ledger struct type is missing its fields");
  return {
    kind: "struct",
    nullable: type.nullable,
    columnType: true,
    fields: type.fields.map((field) => ({
      name: field.name,
      nullable: field.nullable,
      type: publishedTypeForLogical(field.type),
    })),
  };
}

export function fieldsFromSchema(schema: z.ZodType, envelopeVersion?: string): PublishedField[] {
  return appendIdentityColumns(describeObjectSchema(schema).fields, envelopeVersion).map((field) => ({
    name: field.name,
    nullable: field.nullable,
    type: publishedTypeForLogical(field.type),
  }));
}

export function publishedContractForLedger(ledger: string): PublishedContract | undefined {
  const source = ledgerContracts[ledger];
  if (source) return { schemaVersion: source.schemaVersion, fields: fieldsFromSchema(source.schema) };
  if (ledger === "task-performance") {
    const current = TaskPerformanceRawContracts.find(
      (contract) => contract.schemaVersion === TASK_PERFORMANCE_VERSION,
    );
    if (!current) throw new TypeError("No current Task Performance row contract is declared");
    return { schemaVersion: TASK_PERFORMANCE_VERSION, fields: fieldsFromSchema(current.schema) };
  }
  return undefined;
}

export function fieldsForEnvelope(contract: PublishedContract, envelopeVersion: string): PublishedField[] {
  return contract.fields.filter((field) => {
    const version = ROW_IDENTITY_COLUMN_VERSIONS[field.name];
    return version === undefined || version <= envelopeVersion;
  });
}

// Layouts a ledger wrote under its current row schema version before a nullable column was added.
const priorLayouts: Readonly<Record<string, readonly ContractSource[]>> = {
  "topic-tree-cases": TopicTreeCasesRowReadContracts.slice(1),
};

export function priorLayout(
  ledger: string,
  envelopeVersion: string,
  fieldNames: ReadonlySet<string>,
  fieldCount: number,
): PublishedField[] | undefined {
  return (priorLayouts[ledger] ?? [])
    .map((candidate) => fieldsFromSchema(candidate.schema, envelopeVersion))
    .find((fields) =>
      fields.length === fieldCount && fields.every((field) => fieldNames.has(field.name)),
    );
}

export function taskPerformanceLayout(
  rowSchemaVersion: string,
  envelopeVersion: string,
  fieldNames: ReadonlySet<string>,
  fieldCount: number,
): PublishedField[] | undefined {
  return TaskPerformanceRawContracts
    .filter((candidate) => candidate.schemaVersion === rowSchemaVersion)
    .map((candidate) => fieldsFromSchema(candidate.schema, envelopeVersion))
    .find((fields) =>
      fields.length === fieldCount && fields.every((field) => fieldNames.has(field.name)),
    );
}
