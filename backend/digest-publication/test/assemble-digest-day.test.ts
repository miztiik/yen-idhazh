import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUBLISHED_ROW_SCHEMA_VERSION, PublishedRowSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import { ITEM_HEALTH_ROW_VERSION, ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { readLedgerParquet } from "@idhazh/ledger-file-writer";
import {
  DigestDaySchema,
  DigestItemSchema,
} from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { DigestRunFragmentSchema } from "../../../packages/common-contracts/src/schemas/digest-run-fragment.schema";
import { deriveDigestItemId } from "../../../packages/common-contracts/src/schemas/primitives";
import { assembleDigestDay } from "../src/assemble-digest-day";
import { projectDigestReaderNote } from "../src/project-digest-reader-note";
import { foldDigestFragmentsIntoDay } from "../src/fold-digest-fragments-into-day";
import { readDigestWorkerItems } from "../src/read-digest-worker-items";
import { recordPublishedRows } from "../src/record-published-rows";
import { writeDigestCensus } from "../src/write-digest-census";
import {
  AT, DATE, RUN_ID, selectedArticle, selection, shard, workerPayloads,
} from "./read-worker-fixtures";

const EMBEDDING_MODEL = "all-minilm-l6-v2-quantized";
const VECTOR = Buffer.alloc(384, 17).toString("base64");

function itemId(url: string): string {
  return deriveDigestItemId(createHashHex(url));
}

function createHashHex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function publishedItem(url: string, introducedByRun = 1, revision = false) {
  const id = itemId(url);
  return DigestItemSchema.parse({
    item_id: id,
    section_id: "world",
    tags: ["policy"],
    title: `Saved title ${id}`,
    source_url: url,
    source_id: "daily-wire",
    source_name: "Daily Wire",
    published_at: AT,
    time_source: "feed",
    summary: "A saved summary with the facts needed for this day.",
    article_kind: "report",
    sentiment: null,
    stances: null,
    events: [],
    entities: [],
    band: "medium",
    band_reason: "not_scored",
    source_form: "article",
    truncated: false,
    visual: null,
    introduced_by_run: introducedByRun,
    updated_at: revision ? AT : null,
    updated_by_run: revision ? introducedByRun : null,
  });
}

function fragment(
  runId: string,
  completedAt: string,
  items: readonly unknown[],
  embeddings: unknown = null,
) {
  return DigestRunFragmentSchema.parse({
    date: DATE,
    run_id: runId,
    completed_at: completedAt,
    items,
    verticals: null,
    items_planned: items.length,
    failed_item_ids: [],
    embeddings,
  });
}

function existingDay(
  items: readonly unknown[],
  options: { preFragments?: boolean; corrected?: boolean } = {},
) {
  const saved = items.map(item => DigestItemSchema.parse(item));
  if (options.corrected) {
    saved[0] = DigestItemSchema.parse({
      ...saved[0],
      updated_at: AT,
      updated_by_run: 1,
    });
  }
  return DigestDaySchema.parse({
    date: DATE,
    generated_at: AT,
    partial: false,
    items_planned: saved.length,
    items_failed: 0,
    retention_window_months: -1,
    runs: [{
      n: 1,
      at: AT,
      completed_at: options.preFragments ? null : AT,
      run_id: options.preFragments ? null : `${DATE}-9`,
      items_added: saved.length,
    }],
    items: saved,
    leads: [],
    embeddings: null,
  });
}

function workers(
  articles: ReturnType<typeof selectedArticle>[],
  options: { charts?: ReadonlySet<string>; evaluations?: ReadonlyMap<string, number> } = {},
) {
  return readDigestWorkerItems({
    selection: selection(articles),
    dispatchCount: 1,
    accountingDate: DATE,
    completedShards: [shard(0, articles.flatMap(article => {
      const evaluation = options.evaluations?.get(article.item_id);
      return workerPayloads(article, {
        chart: options.charts?.has(article.item_id) ?? false,
        ...(evaluation === undefined ? {} : { evaluation }),
      });
    }))],
  });
}

function assemblyInput(workerItems: ReturnType<typeof workers>) {
  return {
    workers: workerItems,
    completedAt: AT,
    acceptedFragments: [],
    publishedUrlKeys: new Set<string>(),
    sourceNames: { "daily-wire": "Daily Wire" },
    verticalNames: {},
    legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
    deskBounds: {},
    bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
    retentionWindowMonths: -1,
  };
}

describe("digest run fragment contract", () => {
  test("reads the historical vertical field under its current name", () => {
    const parsed = DigestRunFragmentSchema.parse({
      date: DATE,
      run_id: RUN_ID,
      completed_at: AT,
      items: [],
      verticals: [{
        id: "world",
        considered: 4,
        planned: 2,
        live_feeds: 3,
      }],
      items_planned: 4,
    });
    expect(parsed.version).toBe("2026-12-08");
    expect(parsed.verticals?.[0]?.eligible_feeds).toBe(3);
    expect(parsed.verticals?.[0]).not.toHaveProperty("live_feeds");
    expect(() => DigestRunFragmentSchema.parse({
      date: DATE,
      run_id: RUN_ID,
      completed_at: AT,
      items: [],
      verticals: [{ id: "world", considered: 1, planned: 2, eligible_feeds: 1 }],
      items_planned: 0,
    })).toThrow();
  });
});

describe("native day assembly", () => {
  test("records only fresh published items in the native raw ledger", async () => {
    const duplicate = selectedArticle(1);
    const fresh = selectedArticle(2);
    const selected = workers([duplicate, fresh]);
    const previous = existingDay([publishedItem(duplicate.canonical_url)]);
    const prior = fragment(`${DATE}-9`, AT, previous.items);
    const assembly = assembleDigestDay({
      ...assemblyInput(selected), existingDay: previous, acceptedFragments: [prior],
    });
    const stateRoot = await mkdtemp(join(tmpdir(), "published-ledger-"));
    try {
      const result = await recordPublishedRows({
        assembly, workers: selected, stateRoot,
        registration: {
          name: "published", family: "published", grain: "raw-and-compact",
          lifecycle_status: "active", prefix: ["published"],
        },
        settings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
        writer: WriterIdentitySchema.parse({
          run_id: RUN_ID, attempt: 1, job: "assemble", shard: 0, producer: "test.publisher", git_sha: "a".repeat(40),
        }),
      });
      expect(result.status).toBe("written");
      if (result.status !== "written") throw new Error("expected a published ledger file");
      const receipt = result.files[0];
      if (!receipt) throw new Error("expected a published ledger receipt");
      const saved = await readLedgerParquet(join(stateRoot, ...receipt.path.split("/")), "published", {
        schema: PublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION,
      });
      expect(saved.rows.map(entry => entry.row)).toEqual([{
        version: PUBLISHED_ROW_SCHEMA_VERSION, url_key: fresh.url_key,
        published_on: DATE, item_id: fresh.item_id,
      }]);
    } finally {
      await rm(stateRoot, { recursive: true, force: true });
    }
  });

  test("refuses a rendered chart with invalid data or another item identity", () => {
    const current = selectedArticle(1);
    const source = workers([current], { charts: new Set([current.item_id]) });
    const visual = source.items[0]?.visual;
    if (!visual?.spec) throw new Error("expected a rendered chart fixture");
    const other = selectedArticle(2);
    for (const spec of [
      JSON.stringify({ item_id: current.item_id }),
      JSON.stringify({ ...JSON.parse(visual.spec), item_id: other.item_id }),
    ]) {
      const changed = {
        ...source,
        items: source.items.map(item => ({
          ...item,
          visual: item.visual ? { ...item.visual, spec } : null,
        })),
      };
      expect(() => assembleDigestDay(assemblyInput(changed))).toThrow("chart does not match");
    }
  });

  test("folds accepted fragments in landing order, retains vectors, and returns charts by item identity", () => {
    const priorUrl = "https://archive.test/earlier?edition=1";
    const current = selectedArticle(1, { url: "https://example.test/today?edition=1" });
    const priorVector = Buffer.alloc(384, 8).toString("base64");
    const prior = fragment(`${DATE}-9`, `${DATE}T07:00:00Z`, [
      publishedItem(priorUrl),
    ], {
      model_id: EMBEDDING_MODEL, dimensions: 384, dtype: "int8",
      vectors: { [itemId(priorUrl)]: priorVector },
    });

    const input = {
      ...assemblyInput(workers([current], {
        charts: new Set([current.item_id]),
        evaluations: new Map([[current.item_id, 0.9]]),
      })),
      acceptedFragments: [prior],
      embeddings: {
        model_id: EMBEDDING_MODEL,
        dimensions: 384,
        dtype: "int8" as const,
        vectors: { [current.item_id]: VECTOR },
      },
    };

    const result = assembleDigestDay(input);
    expect(result.day?.runs.map(run => run.run_id)).toEqual([`${DATE}-9`, RUN_ID]);
    expect(result.day?.items.map(item => item.item_id)).toEqual([itemId(priorUrl), current.item_id]);
    expect(result.day?.items.map(item => item.introduced_by_run)).toEqual([1, 2]);
    expect(result.day?.items[1]?.band).toBe("high");
    expect(result.day?.embeddings?.vectors).toEqual({
      [itemId(priorUrl)]: priorVector,
      [current.item_id]: VECTOR,
    });
    expect(result.chartWrites.map(write => write.path)).toEqual([
      `digest/${DATE.slice(0, 4)}/${DATE.slice(5, 7)}/${DATE.slice(8, 10)}/${current.item_id}.json`,
    ]);
    expect(result.dayJson?.endsWith("\n")).toBe(true);
    expect(JSON.parse(result.dayJson!).items).toHaveLength(2);
  });

  test("ties settle independently of input order, and a later success clears its daily failure", () => {
    const current = selectedArticle(1);
    const unresolved = selectedArticle(2);
    const first = {
      ...fragment(`${DATE}-10`, AT, []),
      items_planned: 2, failed_item_ids: [current.item_id, unresolved.item_id],
    };
    const second = fragment(`${DATE}-11`, AT, [publishedItem("https://example.test/earlier")]);
    const input = {
      ...assemblyInput(workers([current])), acceptedFragments: [second, first],
    };
    const assembled = assembleDigestDay(input);
    expect(assembled.day?.runs.map(run => run.run_id)).toEqual([`${DATE}-10`, `${DATE}-11`, RUN_ID]);
    expect(assembled.day?.items.at(-1)?.item_id).toBe(current.item_id);
    expect(assembled.day).toMatchObject({ generated_at: AT, items_failed: 1, partial: true });
    expect(assembleDigestDay({ ...input, acceptedFragments: [first, second] }).dayJson).toBe(assembled.dayJson);
  });

  test("reuses sealed confidence, but refuses changed retained prose", () => {
    const scored = selectedArticle(1);
    const unscored = selectedArticle(2);
    const input = assemblyInput(workers([scored, unscored], {
      evaluations: new Map([[scored.item_id, 0.9]]),
    }));
    const first = assembleDigestDay({
      ...input, bandThresholds: { band_high_min: 0.95, band_medium_min: 0.5 },
    });
    const fragment = first.fragment;
    if (fragment === null) throw new Error("Expected a sealed fragment");
    const confidence = (items: typeof fragment.items) =>
      new Map(items.map(item => [item.item_id, [item.band, item.band_reason]]));
    expect(confidence(fragment.items)).toEqual(new Map([
      [scored.item_id, ["medium", "faithfulness"]],
      [unscored.item_id, ["medium", "not_scored"]],
    ]));
    const replay = assembleDigestDay({ ...input, retainedFragment: fragment });
    expect(confidence(replay.fragment!.items)).toEqual(confidence(fragment.items));
    expect(() => assembleDigestDay({
      ...input,
      retainedFragment: {
        ...fragment,
        items: fragment.items.map(item => item.item_id === scored.item_id
          ? { ...item, summary: "This was not the saved worker summary." } : item),
      },
    })).toThrow("does not match the saved completed worker output");
  });

  test("files the sealed worker measurement and a fallback for an absent shard", async () => {
    const finished = selectedArticle(1);
    const absent = selectedArticle(2, { worker_assignment: 1 });
    const members = workerPayloads(finished).map(member => member.name.endsWith(".health.json") ? {
      ...member,
      bytes: Buffer.from(JSON.stringify({
        ...JSON.parse(Buffer.from(member.bytes).toString("utf8")), summarize_ms: 321,
      })),
    } : member);
    const admission = readDigestWorkerItems({
      selection: selection([finished, absent]),
      dispatchCount: 2,
      accountingDate: DATE,
      completedShards: [shard(0, members)],
    });
    const root = await mkdtemp(join(tmpdir(), "digest-census-"));
    try {
      const result = await writeDigestCensus({
        admission, outputRoot: root,
        writer: WriterIdentitySchema.parse({
          run_id: `${DATE}-9`, attempt: 2, job: "assemble", shard: 0,
          producer: "services.digest_publisher", git_sha: "a".repeat(40),
        }),
        registration: {
          name: "item-health", family: "item-health", grain: "raw-and-compact",
          lifecycle_status: "active", prefix: ["item-health"],
        },
        settings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
        extraction: { max_per_article: 50, min_chart_points: 2 },
      });
      if (result.status !== "written") throw new Error("Expected one census file");
      const held = await readLedgerParquet(join(root, ...result.files[0]!.path.split("/")), "item-health", {
        schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION,
      });
      const rows = new Map(held.rows.map(({ row }) => [row.item_id, row]));
      expect(rows.size).toBe(2);
      expect(rows.get(finished.item_id)).toMatchObject({
        run_id: RUN_ID, machine_job: "work", machine_shard: 0, summarize_ms: 321, outcome: "ok",
      });
      expect(rows.get(absent.item_id)).toMatchObject({
        run_id: RUN_ID, machine_job: null, machine_shard: null, stage: "plan", code: "not_attempted",
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("keeps historical feed addresses and counts a relabelled story under its display desk", () => {
    const archivedItem = (vertical: string, desk: string | null) => {
      const item = publishedItem(`https://archive.test/${vertical}-story`);
      delete item.section_id;
      delete item.tags;
      return DigestItemSchema.parse({ ...item, item_id: `${vertical}-01`, vertical, desk });
    };
    const archived = archivedItem("energy", "ai");
    const sameDesk = archivedItem("ai", null);
    const held = fragment(`${DATE}-9`, AT, [archived, sameDesk]);
    const day = foldDigestFragmentsIntoDay(DATE, [held], assemblyInput(workers([selectedArticle(1)])));

    expect(day.items.find(item => item.item_id === "energy-01")).toMatchObject({
      vertical: "energy", desk: "ai",
    });
    expect(day.verticals?.map(({ id, count, desk_count }) => ({ id, count, desk_count }))).toEqual([
      { id: "ai", count: 1, desk_count: 2 },
      { id: "energy", count: 1, desk_count: 0 },
    ]);
  });

  test("explains an abstract and a cut without claiming that all the text was read", () => {
    const abstract = { source_form: "abstract" as const, truncated: true, source_word_count: 400, word_count: 200 };
    expect(projectDigestReaderNote(abstract))
      .toBe("This is a summary of the source's abstract. We could only read the first 50 percent of this page.");
    expect(projectDigestReaderNote({ ...abstract, source_form: "article", word_count: 399 }))
      .toBe("We could only read the first part of this page.");
  });

  test("publishes the selected rank and effective classification, not the raw model labels", () => {
    const article = {
      ...selectedArticle(1), published_at_source: "selection",
      timing_at: `${DATE}T08:29:00Z`, timing_basis: "first_seen",
    };
    const members = workerPayloads(article).map(member => {
      const fields = member.name.endsWith(".summary.json") ? {
        article_kind: "announcement", sentiment: "positive", stance_gate_open: false,
        stances: { "stance-on-state-power": "not-applicable" },
        raw_stances: { "stance-on-state-power": "statism" },
      } : member.name.endsWith(".article.json") ? { rank_score: 1.7 } : null;
      return fields === null ? member : {
        ...member,
        bytes: new TextEncoder().encode(JSON.stringify({
          ...JSON.parse(new TextDecoder().decode(member.bytes)), ...fields,
        })),
      };
    });
    const selected = selection([article]);
    const settled = readDigestWorkerItems({
      selection: { ...selected, rank_offset: 1 }, dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, members)],
    });
    const { day } = assembleDigestDay(assemblyInput(settled));
    const card = day?.items[0];
    expect(card).toMatchObject({
      article_kind: "announcement", sentiment: "positive", published_at: article.timing_at,
      time_source: "first_seen", rank_score: 1.7,
      stances: [{ axis: "stance-on-state-power", value: "not-applicable" }],
    });
    expect(card).not.toHaveProperty("raw_stances");
  });

  test("skips a URL already in the exact base edition without changing its day or fragments", () => {
    const duplicate = selectedArticle(1);
    const saved = publishedItem(duplicate.canonical_url);
    const previous = existingDay([saved]);
    const result = assembleDigestDay({
      ...assemblyInput(workers([duplicate])),
      existingDay: previous,
      publishedUrlKeys: new Set([duplicate.url_key]),
    });
    expect(result.changed).toBe(false);
    expect(result.itemsSkipped).toBe(1);
    expect(result.itemsFailed).toBe(0);
    expect(result.day).toEqual(previous);
    expect(result.dayJson).toBeNull();
    expect(result.fragment).toBeNull();
    expect(result.fragmentJson).toBeNull();
  });

  test("keeps a pre-fragment day and refuses corrected editions", () => {
    const current = selectedArticle(1);
    const previous = existingDay([publishedItem("https://archive.test/old")], { preFragments: true });
    const result = assembleDigestDay({
      ...assemblyInput(workers([current])),
      existingDay: previous,
    });

    expect(result.day).toEqual(previous);
    expect(result.dayJson).toBeNull();
    expect(result.itemsPublished).toBe(0);
    expect(result.fragment?.run_id).toBe(RUN_ID);
    expect(() => assembleDigestDay({
      ...assemblyInput(workers([current])),
      existingDay: existingDay([publishedItem("https://archive.test/revised")], { corrected: true }),
    })).toThrow("corrected edition");
  });

  test("leaves an all-duplicate corrected edition unchanged", () => {
    const duplicate = selectedArticle(1);
    const previous = existingDay([publishedItem(duplicate.canonical_url)], { corrected: true });
    const result = assembleDigestDay({
      ...assemblyInput(workers([duplicate])), existingDay: previous,
    });
    expect(result.day).toEqual(previous);
    expect(result.changed).toBe(false);
    expect(result.fragment).toBeNull();
    expect(result.itemsSkipped).toBe(1);
  });

  test("does not settle duplicate selection against a different date or missing worker output", () => {
    const duplicate = selectedArticle(1);
    const previous = existingDay([publishedItem(duplicate.canonical_url)]);
    const otherDate = "2026-12-17";
    expect(() => assembleDigestDay({
      ...assemblyInput(workers([duplicate])),
      existingDay: {
        ...previous, date: otherDate,
        runs: previous.runs.map(run => ({ ...run, run_id: `${otherDate}-9` })),
      },
    })).toThrow("another digest date");
    const incomplete = readDigestWorkerItems({
      selection: selection([duplicate]), dispatchCount: 1, accountingDate: DATE, completedShards: [],
    });
    expect(() => assembleDigestDay({
      ...assemblyInput(incomplete), existingDay: previous,
    })).toThrow("unfinished worker output");
    const extractedOnly = readDigestWorkerItems({
      selection: selection([duplicate]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, workerPayloads(duplicate)
        .filter(member => member.name === "inputs.json" || member.name.endsWith(".article.json")))],
    });
    expect(() => assembleDigestDay({
      ...assemblyInput(extractedOnly), existingDay: previous,
    })).toThrow("unfinished worker output");
  });

  test("keeps distinct resource queries and does not count skipped duplicates as failed", () => {
    const current = selectedArticle(1, { url: "https://example.test/story?edition=2" });
    const previousUrlKey = createHashHex("https://example.test/story?edition=1");
    const result = assembleDigestDay({
      ...assemblyInput(workers([current])),
      publishedUrlKeys: new Set([previousUrlKey]),
    });
    expect(result.itemsSkipped).toBe(0);
    expect(result.itemsPublished).toBe(1);
    expect(result.itemsFailed).toBe(0);
    expect(result.day?.items[0]?.source_url).toBe(current.canonical_url);
  });

  test("counts a completed degraded extraction without claiming a published summary", () => {
    const current = selectedArticle(1);
    const members = workerPayloads(current)
      .filter(member => !member.name.endsWith(".summary.json"))
      .map(member => {
        if (!member.name.endsWith(".article.json")) return member;
        const article = JSON.parse(new TextDecoder().decode(member.bytes));
        return { ...member, bytes: new TextEncoder().encode(JSON.stringify({ ...article, failure_code: "too_short" })) };
      });
    const source = readDigestWorkerItems({
      selection: selection([current]), dispatchCount: 1, accountingDate: DATE,
      completedShards: [shard(0, members)],
    });
    const result = assembleDigestDay(assemblyInput(source));
    expect(result.itemsSucceeded).toBe(1);
    expect(result.itemsPublished).toBe(0);
    expect(result.itemsFailed).toBe(0);
    expect(result.itemsSkipped).toBe(0);
  });
});
