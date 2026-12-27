/** What native and Python-owned Parquet column shapes does the site publish? */
import {
  CANARY_RUN_VERSION, CANARY_VERDICT_VERSION, COUNCIL_RUN_RECORD_VERSION,
  ROW_IDENTITY_COLUMN_VERSIONS, SIMILARITY_HOLDOUT_PAIR_VERSION,
  STORY_CLUSTERS_ROW_VERSION, STORY_GROUPING_ROW_VERSION, TASK_PERFORMANCE_VERSION,
  CanaryRunRowSchema, CanaryVerdictRowSchema, CollectionPruneRowContract, CouncilRunRecordSchema,
  HostFingerprintRowContract, LiveTelemetryRunRowContract, PagesPublicationRowContract,
  SimilarityHoldoutPairSchema, StoryClustersRowSchema, StoryGroupingRowSchema,
  TaskPerformanceRawContracts, TopicMetricsRowContract, TopicQualityRowContract, TopicTreeCasesRowContract,
  TopicTreeVerdictsRowContract, TreeSettingTrialsRowContract, VisualPruneRowContract,
} from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema, type LogicalField, type LogicalType } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { SimilarityThresholdStoredRowContract } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import {
  PythonOwnedLedgerProjections,
  type PublishedContract, type PublishedField, type PublishedType,
} from "./python-owned-ledger-projections";

type ContractSource = { schema: z.ZodType; schemaVersion: string };

const nativeContracts: Readonly<Record<string, ContractSource>> = {
  gardener: CollectionPruneRowContract,
  "pair-verdicts": SimilarityPairRowContract,
  "threshold-history": SimilarityThresholdStoredRowContract,
  "story-grouping": { schema: StoryGroupingRowSchema, schemaVersion: STORY_GROUPING_ROW_VERSION },
  "story-clusters": { schema: StoryClustersRowSchema, schemaVersion: STORY_CLUSTERS_ROW_VERSION },
  "holdout-pairs": { schema: SimilarityHoldoutPairSchema, schemaVersion: SIMILARITY_HOLDOUT_PAIR_VERSION },
  "council-run-records": { schema: CouncilRunRecordSchema, schemaVersion: COUNCIL_RUN_RECORD_VERSION },
  "canary-runs": { schema: CanaryRunRowSchema, schemaVersion: CANARY_RUN_VERSION },
  "canary-verdicts": { schema: CanaryVerdictRowSchema, schemaVersion: CANARY_VERDICT_VERSION },
  "pages-publications": PagesPublicationRowContract,
  "live-telemetry-runs": LiveTelemetryRunRowContract,
  "host-fingerprint": HostFingerprintRowContract,
  "visual-prunes": VisualPruneRowContract,
  "topic-quality": TopicQualityRowContract,
  "topic-metrics": TopicMetricsRowContract,
  "topic-tree-cases": TopicTreeCasesRowContract,
  "topic-tree-verdicts": TopicTreeVerdictsRowContract,
  "tree-setting-trials": TreeSettingTrialsRowContract,
};

export function typeToLogical(type: PublishedType): LogicalType {
  if (type.kind === "scalar") {
    if (!type.scalar) throw new TypeError("Published ledger scalar type is missing its scalar kind");
    if (type.scalar === "list<string>") {
      // The Python flat-list column uses Arrow's nullable item field.
      return {
        kind: "list", nullable: type.nullable, itemNullable: true,
        itemType: { kind: "scalar", scalar: "string", nullable: true },
      };
    }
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
  const native = nativeContracts[ledger];
  if (native) return { schemaVersion: native.schemaVersion, fields: fieldsFromSchema(native.schema) };
  const projection = PythonOwnedLedgerProjections[ledger];
  if (projection) return projection;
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
