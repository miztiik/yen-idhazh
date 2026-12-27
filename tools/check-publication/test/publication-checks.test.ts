import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBuiltSite, isSupportedHostStamp, SiteLimitsSchema } from "../src/check-built-site";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import {
  FeedRetirementRowContract, FOOTER_METADATA_KEYS, LEGACY_HOST_FINGERPRINT_VERSIONS, OPTIONAL_FOOTER_METADATA_KEYS,
  RowIdentitySchema, TopicTreeCasesRowReadContracts,
} from "@idhazh/common-contracts";
import { createUnitId, decodeParquetTable, persistLedger, readParquetFooter } from "@idhazh/ledger-file-writer";
import { serializeParquet } from "../../../packages/ledger-file-writer/src/parquet/wasm-serializer";
import { publishedContractForLedger } from "../src/published-ledger-contracts";
import { SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import { SimilarityThresholdStoredRowContract, SimilarityThresholdStoredRowSchema } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { z } from "zod";

const REPOSITORY_ROOT = join(import.meta.dir, "../../..");
test("judge publication columns retain native order, versions and nullable reason text", () => {
  for (const [ledger, native] of [
    ["pair-verdicts", SimilarityPairRowContract],
    ["threshold-history", SimilarityThresholdStoredRowContract],
  ] as const) {
    const published = publishedContractForLedger(ledger)!;
    const properties = Object.keys(z.toJSONSchema(native.schema).properties!);
    expect(published.schemaVersion).toBe(native.schemaVersion);
    expect(published.fields.slice(0, properties.length).map(field => field.name)).toEqual(properties);
    for (const name of ["verdict_reason", "verdict_swapped_reason", "canary_reasons"]) {
      if (!properties.includes(name)) continue;
      expect(published.fields.find(field => field.name === name)).toMatchObject({
        nullable: true, type: { kind: "scalar", scalar: "string", nullable: true },
      });
    }
  }
});

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return value as Record<string, unknown>;
}

test("the built-site gate measures the completed tree and refuses its configured Pages cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-checks-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "frontend", "build");
  mkdirSync(siteTree, { recursive: true });
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 1, 0x61);
  writeFileSync(join(siteTree, "index.html"), bytes);

  const config = object(JSON.parse(readFileSync(join(REPOSITORY_ROOT, "config", "idhazh.json"), "utf8")));
  const retention = object(config.retention);
  retention.site_budget_mb = 1;
  retention.pages_hard_cap_mb = 2;
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "config", "idhazh.json"), `${JSON.stringify(config)}\n`);

  await expect(checkBuiltSite(root, siteTree)).rejects.toThrow("exceeding the 2 MB Pages cap");

  const inventory = object(JSON.parse(readFileSync(`${siteTree}.publication.json`, "utf8")));
  expect(inventory.total_bytes).toBe(bytes.length);
  expect(inventory.total_items).toBe(0);
  expect(inventory.entries).toEqual([
    { root: "public", path: "index.html", bytes: bytes.length, items: 0 },
  ]);
});

test("the built-site gate accepts lexical path ordering independent of locale rules", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-path-order-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  mkdirSync(siteTree);
  writeFileSync(join(siteTree, "404.html"), "a");
  writeFileSync(join(siteTree, "__data.json"), "b");

  await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).rejects.toThrow(
    "Published site contains no registered Parquet ledgers",
  );
  const inventory = object(JSON.parse(readFileSync(`${siteTree}.publication.json`, "utf8")));
  expect((inventory.entries as { path: string }[]).map((entry) => entry.path)).toEqual([
    "404.html",
    "__data.json",
  ]);
});

test("the shared ledger catalog parser accepts the committed registry", () => {
  const registry = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "config", "ledgers.json"), "utf8"));
  const catalog = parseLedgerCatalog(registry);

  expect(catalog.require("host-fingerprint")).toEqual({
    name: "host-fingerprint",
    grain: "raw-and-compact",
    prefix: "host-fingerprint",
    publish_to_data_explorer: true,
  });
});

test("host row stamps reject future dates and retain the legacy stamps", () => {
  expect(LEGACY_HOST_FINGERPRINT_VERSIONS.every(isSupportedHostStamp)).toBe(true);
  expect(isSupportedHostStamp("2099-01-01")).toBe(false);
});

test("site limits apply their defaults and refuse values outside the Pages boundary", () => {
  expect(SiteLimitsSchema.parse({})).toEqual({ site_budget_mb: 800, pages_hard_cap_mb: 1024 });
  for (const retention of [
    { site_budget_mb: 0 }, { site_budget_mb: 1.5 },
    { pages_hard_cap_mb: 0 }, { pages_hard_cap_mb: 1025 },
  ]) {
    expect(SiteLimitsSchema.safeParse(retention).success).toBe(false);
  }
});

test("the built-site gate refuses an over-limit configured Pages cap", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-invalid-cap-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  mkdirSync(siteTree);
  writeFileSync(join(siteTree, "index.html"), "a");
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config", "idhazh.json"), JSON.stringify({
    retention: { pages_hard_cap_mb: 1025 },
  }));
  await expect(checkBuiltSite(root, siteTree)).rejects.toThrow("retention.pages_hard_cap_mb");
});

test("the built-site gate reads a compact file stamped by the historical writer", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-historical-writer-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  const day = "2026-11-19";
  const writer = {
    run_id: `${day}-2`, attempt: 1, job: "run-tasks" as const, pipeline_name: null, task_name: null,
    shard: 0, producer: "validation", git_sha: "a".repeat(40),
  };
  const catalog = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "config", "ledgers.json"), "utf8")) as {
    families: { name: string; lifecycle_status: "active"; ledgers: { name: string; prefix: string[] }[] }[];
  };
  const family = catalog.families.find((candidate) => candidate.name === "feed-retirements")!;
  const { run_id, attempt, job, pipeline_name, task_name, shard } = writer;
  const identity = {
    ledger: "feed-retirements" as const, covers: day, run_id, attempt, job, pipeline_name, task_name, shard,
    unit_id: createUnitId({
      ledger: "feed-retirements", covers: day, runId: run_id, job, pipelineName: pipeline_name,
      taskName: task_name, shard, producer: writer.producer,
    }),
  };
  const row = FeedRetirementRowContract.schema.parse({
    feed_id: "example-feed", endpoint_key: "a".repeat(64), retired_on: day, decided_by_run: run_id,
    cause: "http_410", evidence_run_ids: [`${day}-1`],
  });
  const result = await persistLedger({
    ledger: "feed-retirements",
    rowContract: FeedRetirementRowContract,
    rows: [{ identity, row }],
    period: { tier: "compact", period: "daily", covers: day, builtFrom: 1 },
    writerContext: writer,
    registryEntry: {
      name: "feed-retirements", family: family.name, lifecycle_status: family.lifecycle_status,
      grain: "raw-and-compact", prefix: family.ledgers[0]!.prefix,
    },
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    outputRoot: join(siteTree, "state"),
  });
  if (result.status !== "written") throw new Error("the fixture file was not written");
  const target = join(siteTree, "state", result.files[0]!.path);
  const bytes = readFileSync(target);
  const fail = (message: string, cause?: unknown) => new Error(message, { cause });
  const footer = new Map(readParquetFooter(bytes, FOOTER_METADATA_KEYS, OPTIONAL_FOOTER_METADATA_KEYS, fail));
  footer.delete("ARROW:schema");
  footer.set("writer", "idhazh.ledger.parquet");
  writeFileSync(target, (await serializeParquet(decodeParquetTable(bytes, fail), footer as Map<string, string>, "zstd")).data);
  await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).resolves.toBeUndefined();
});

test("the built-site gate reads tree cases written before the topic name column", async () => {
  const root = mkdtempSync(join(tmpdir(), "publication-tree-cases-"));
  temporaryRoots.push(root);
  const siteTree = join(root, "build");
  const subjects = (["first", "second"] as const).map(role =>
    ({ story_key: "a".repeat(64), day: "2026-12-26", role, story_cluster_id: null, event_id: null }));
  const contract = TopicTreeCasesRowReadContracts[1]!;
  const result = await persistLedger({
    ledger: "topic-tree-cases",
    rowContract: contract,
    rows: [contract.schema.parse({
      date: "2026-12-26", run_id: "2026-12-26-1", case_id: "pair-1", task: "same_occurrence", subject_ids: subjects,
      features: [], day_gap: 0, sampling_probability: 0.5, planted_expected: null, window: "live",
    })],
    period: { tier: "raw", covers: "2026-12-26" },
    writerContext: {
      run_id: "2026-12-26-1", attempt: 1, job: null, pipeline_name: "track-topics", task_name: "record", shard: 0,
      producer: "track-topics.record", git_sha: "a".repeat(40),
    },
    registryEntry: {
      name: "topic-tree-cases", family: "topic-tree-cases", lifecycle_status: "active", grain: "raw-and-compact",
      prefix: ["topic-tree-cases"],
    },
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    outputRoot: join(siteTree, "state"),
  });
  expect(result.status).toBe("written");
  await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).resolves.toBeUndefined();
});

test("same-day threshold files retain readable retired columns but not misspelled ones", async () => {
  const root = mkdtempSync(join(REPOSITORY_ROOT, ".publication-threshold-retirement-"));
  temporaryRoots.push(root);
  const contract = publishedContractForLedger("threshold-history")!;
  const identity = new Set(Object.keys(RowIdentitySchema.shape).filter(key => key !== "run_id"));
  const shape: Record<string, z.ZodType> = {};
  const row: Record<string, unknown> = {};
  for (const field of contract.fields.filter(field => !identity.has(field.name))) {
    const scalar = field.type.scalar;
    const schema = scalar === "string" ? z.string() : scalar === "int64" ? z.int() : z.number();
    shape[field.name] = field.nullable ? schema.nullable() : schema;
    row[field.name] = field.nullable ? null : scalar === "string" ? "recorded" : 0;
  }
  Object.assign(row, {
    version: "2026-12-21", date: "2026-12-20", run_id: "2026-12-21-1",
    scorer_model: "encoder", cosine_weight: 1, config_versions: '{"judges/similarity.json":"2026-12-21"}',
    lower_threshold_before: 0.7, lower_share_level: 0.25, lower_pull_centre: 1,
    lower_move_limited_by: "none", lower_held_because: "not_enough_evidence", lower_threshold_after: 0.7,
    upper_threshold_before: 0.9, upper_share_level: 0.9, upper_pull_centre: 1,
    upper_move_limited_by: "none", upper_held_because: "not_enough_evidence", upper_threshold_after: 0.9,
    runners_expected: 1,
  });
  expect(SimilarityThresholdStoredRowSchema.safeParse(row).success).toBe(true);
  const retired = {
    above_upper_pairs_available: 2, above_upper_pairs_usable: 1, above_upper_same_story_estimated: 2,
    below_lower_pairs_available: 2, below_lower_pairs_usable: 1, below_lower_different_story_estimated: 2,
    lower_move: 0, upper_move: 0, lower_pull_spread: 8, upper_pull_spread: 8,
    pairs_timed_out: 0, decode_seconds_total: 1, decode_seconds_slowest_runner: 1,
    merge_floor_support: '{"first_date":null,"nights_used":0,"usable_at_or_above":0,"usable_below":0,"width":0.03}',
  };
  for (const name of Object.keys(retired)) expect(shape).not.toHaveProperty(name);
  const retiredShape = Object.fromEntries(Object.entries(retired).map(([name, value]) =>
    [name, (typeof value === "string" ? z.string() : z.number()).nullable()]));
  for (const generation of ["absent", "null", "populated", "typo", "old", "missing-nullable", "invalid-row"] as const) {
    const siteTree = join(root, generation);
    const oldShape = generation === "absent" ? {} : retiredShape;
    const oldCells = generation === "absent" ? {}
      : generation === "null" ? Object.fromEntries(Object.keys(retired).map(key => [key, null])) : retired;
    const typo = generation === "typo" ? { lower_mvoe: z.number() } : {};
    const businessShape = generation === "missing-nullable"
      ? Object.fromEntries(Object.entries(shape).filter(([name]) => row[name] !== null)) : shape;
    const result = await persistLedger({
      ledger: "threshold-history",
      rowContract: {
        schemaVersion: generation === "old" ? "2026-11-18" : contract.schemaVersion,
        schema: z.strictObject({ ...businessShape, ...oldShape, ...typo }),
      },
      rows: [{
        ...Object.fromEntries(Object.entries(row).filter(([name]) => Object.hasOwn(businessShape, name))),
        ...oldCells,
        ...(generation === "old" ? { version: "2026-11-18" } : {}),
        ...(generation === "typo" ? { lower_mvoe: 0 } : {}),
        ...(generation === "invalid-row" ? { lower_threshold_after: 1 } : {}),
      }],
      period: { tier: "raw", covers: "2026-12-20" },
      writerContext: {
        run_id: "2026-12-21-1", attempt: 1, job: "save_council_results",
        pipeline_name: null, task_name: null, shard: 0,
        producer: "tests.threshold-retirement", git_sha: "a".repeat(40),
      },
      registryEntry: {
        name: "threshold-history", family: "content-similarity-judge", lifecycle_status: "active",
        grain: "raw-and-compact", prefix: ["content-similarity-judge", "threshold-history"],
      },
      ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
      outputRoot: join(siteTree, "state"),
    });
    expect(result.status).toBe("written");
    if (generation === "typo" || generation === "invalid-row") {
      await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).rejects.toThrow();
    } else {
      await expect(checkBuiltSite(REPOSITORY_ROOT, siteTree)).resolves.toBeUndefined();
    }
  }
});
