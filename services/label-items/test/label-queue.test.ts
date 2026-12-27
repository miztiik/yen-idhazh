import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evidenceName, EvidenceItemSchema } from "@idhazh/common-contracts/schemas/evidence-item";
import { EvalRowContract, EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { persistLedger } from "../../../packages/ledger-file-writer/src/index";
import { createLabelApp } from "../src/create-label-app";
import { ITEM_PATH, RECORD_PATH } from "../src/declare-label-api";
import { LABEL_COLUMNS } from "../src/declare-label-row";
import { decileOf, drawLabelQueue, labelId, shortfalls } from "../src/draw-label-queue";
import { findLabelEvidence, REFUSALS } from "../src/find-label-evidence";
import { openLabelQueue } from "../src/open-label-queue";
import { recordLabel, LABELS_PATH } from "../src/record-label";
import { runLabelSession } from "../src/run-label-session";

const CHECKOUT = fileURLToPath(new URL("../../..", import.meta.url));
await mkdir(join(CHECKOUT, "backend", "var"), { recursive: true });
const SCRATCH = await mkdtemp(join(CHECKOUT, "backend", "var", "label-items-test-"));
afterAll(() => rm(SCRATCH, { recursive: true, force: true }));

const LIVE = "hhem-2.1-open@a1b2c3d4;weights-9f8e7d6c;metrics-1;bands=0.80/0.50";
const DAY = "2026-09-02";
const PREMISE = "Example Lab published a smaller model today and said inference cost fell by about a third.";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const pad = (value: number) => value.toString(16).padStart(64, "0");

function evalRow(sequence: number, changes: Partial<EvalRow> = {}): EvalRow {
  const hhem = changes.hhem ?? 0.91;
  return EvalRowSchema.parse({
    date: DAY, run_id: `${DAY}-1`, item_id: `ai-${String(sequence).padStart(4, "0")}`, url_key: pad(sequence),
    source_url: `https://example.test/story/${sequence}`, title: `Story ${sequence}`, vertical: "energy",
    model_id: "model", summary_attempt: 1, hhem, hhem_full: hhem, hhem_delta: 0, truncation_flagged: false,
    compression: 0.1, extraction_suspect: false, band: "high", source_words: 900, summary_words: 90,
    output_digest: pad(sequence + 1_000_000), scorer_version: LIVE, scored_at: `${DAY}T06:00:00Z`,
    source_digest: sha(PREMISE), ...changes,
  });
}

function evidenceOf(row: EvalRow, premise = PREMISE) {
  return EvidenceItemSchema.parse({
    version: "2026-09-13T22:00", url_key: row.url_key, output_digest: row.output_digest,
    scorer_version: row.scorer_version, date: row.date, run_id: row.run_id, item_id: row.item_id,
    source_url: row.source_url, title: row.title, source_digest: sha(premise), premise, summary: "A smaller model.",
  });
}

async function put(directory: string, row: EvalRow, body: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, evidenceName(row)), body);
}

/** A checkout of its own: config with one labeller, a ledger the real writer filled, and evidence for each row. */
async function sittingRoot(name: string, rows: EvalRow[]): Promise<string> {
  const root = join(SCRATCH, name);
  await mkdir(join(root, "config"), { recursive: true });
  const app = JSON.parse(await readFile(join(CHECKOUT, "config", "idhazh.json"), "utf8"));
  app.evaluation.labellers = ["sam"];
  await writeFile(join(root, "config", "idhazh.json"), JSON.stringify(app));
  for (const file of ["ledgers.json", "feed-ingest-plan.json"]) {
    await copyFile(join(CHECKOUT, "config", file), join(root, "config", file));
  }
  const written = await persistLedger({
    ledger: "summary-quality-evals", rowContract: EvalRowContract, rows, outputRoot: join(root, "state"),
    registryEntry: {
      name: "summary-quality-evals", family: "summary-quality-evals", grain: "raw-and-compact",
      lifecycle_status: "active", prefix: ["summary-quality-evals"],
    },
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
    period: { tier: "raw", covers: DAY },
    writerContext: {
      run_id: `${DAY}-1`, attempt: 1, job: "assemble", pipeline_name: null, task_name: null, shard: 0,
      producer: "tests.label-items", git_sha: "0".repeat(40),
    },
  });
  if (written.status !== "written") throw new Error("the evaluation rows were not written");
  for (const row of rows) await put(join(root, "backend", "var", "evidence", DAY), row, JSON.stringify(evidenceOf(row)));
  return root;
}

test("the draw keeps one scorer, caps each decile, never borrows, and is shuffled by label id", () => {
  const rows = [
    evalRow(900, { scorer_version: "older", hhem: 0.05, hhem_full: 0.05 }),
    ...Array.from({ length: 66 }, (_, n) => {
      const hhem = n < 63 ? (Math.floor(n / 7) * 10 + 5) / 100 : 0.95;
      return evalRow(n, { hhem, hhem_full: hhem });
    }),
  ];
  const draw = { drawId: "d1", scorer: LIVE, perDecile: 6 };
  const queue = drawLabelQueue(rows, draw);
  expect(queue.map(row => row.label_id)).toEqual(drawLabelQueue(rows, draw).map(row => row.label_id));
  expect(queue.map(row => row.label_id)).toEqual(queue.map(row => row.label_id).toSorted());
  expect(queue.map(row => row.label_id)).not.toEqual(drawLabelQueue(rows, { ...draw, drawId: "d2" }).map(row => row.label_id));
  expect(new Set(queue.map(row => row.scorer_version))).toEqual(new Set([LIVE]));
  expect(queue).toHaveLength(9 * 6 + 3);
  expect(shortfalls(queue, 6)).toEqual([[9, 3]]);
  const deciles = queue.map(row => decileOf(row.hhem));
  expect(deciles).not.toEqual(deciles.toSorted((a, b) => a - b));
  expect([decileOf(0), decileOf(0.8), decileOf(1)]).toEqual([0, 8, 9]);
  // The key a committed label is deduplicated by.
  expect(labelId(evalRow(4), "2026-09-02-decile-6")).toBe("6b6caef4ffddca56");
});

test("a row is judged only against evidence proved to be the text the scorer read", async () => {
  const package_ = join(SCRATCH, "package");
  const row = evalRow(1);
  expect((await findLabelEvidence(package_, row, 4)).refusal).toBe(REFUSALS.notHeld);
  expect((await findLabelEvidence(package_, { ...row, source_digest: null }, 4)).refusal).toBe(REFUSALS.noDigest);
  await put(join(package_, "evidence-3"), row, JSON.stringify(evidenceOf(row)));
  expect((await findLabelEvidence(package_, row, 4)).item?.premise).toBe(PREMISE);
  const elsewhere = evalRow(2);
  await put(package_, elsewhere, JSON.stringify(evidenceOf(elsewhere, "A different article.")));
  expect((await findLabelEvidence(package_, elsewhere, 4)).refusal).toBe(REFUSALS.differentText);
  const edited = evalRow(3);
  await put(package_, edited, JSON.stringify({ ...evidenceOf(edited), premise: "edited" }));
  expect((await findLabelEvidence(package_, edited, 4)).refusal).toBe(REFUSALS.unreadable);
});

test("one sitting records one row per prompt, only for a labeller on the roster", async () => {
  const rows = [evalRow(1), evalRow(2), evalRow(3, { source_digest: null })];
  const root = await sittingRoot("sitting", rows);
  const session = await openLabelQueue({ root });
  expect(session.lines.join("\n")).toContain("labellable       2 of 3");
  expect(session.labellers).toEqual(["sam"]);
  const answers = ["y", "i", "the figure is not there", "q"];
  const printed: string[] = [];
  const written = await runLabelSession({
    root, session, labeller: "sam", write: line => printed.push(line), ask: async () => answers.shift() ?? null,
  });
  expect(written).toBe(1);
  expect(printed.join("\n")).toContain(PREMISE);
  const [header, record] = (await readFile(join(root, LABELS_PATH), "utf8")).split("\n");
  expect(header).toBe(LABEL_COLUMNS.join(","));
  expect(record).toContain(",unsupported,invented_fact,sam,");
  expect(record).toEndWith(",the figure is not there,False");
});

test("the API records a verdict only for the item it served, and only once", async () => {
  const root = await sittingRoot("api", [evalRow(1), evalRow(2)]);
  const app = createLabelApp({
    root, settings: {
      version: "2026-12-27", changelog: [{ version: "2026-12-27", change: "test" }], hostname: "127.0.0.1", port: 0,
      idle_timeout_seconds: 30, max_body_bytes: 4096, body_read_timeout_ms: 1000,
    },
  });
  const post = async (path: string, body: unknown) => {
    const response = await app.fetch(new Request(`http://127.0.0.1${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  expect((await post(ITEM_PATH, { labeller: "nobody" })).body.code).toBe("UNKNOWN_LABELLER");
  const first = (await post(ITEM_PATH, { labeller: "sam" })).body.item;
  expect(first.premise).toBe(PREMISE);
  expect((await post(RECORD_PATH, { labeller: "sam", label_id: "not-served", tag: "none" })).status).toBe(409);
  expect((await post(RECORD_PATH, { labeller: "sam", label_id: first.label_id, tag: "none" })).body.written).toBe(1);
  expect((await post(RECORD_PATH, { labeller: "sam", label_id: first.label_id, tag: "none" })).status).toBe(409);
  expect((await post(ITEM_PATH, { labeller: "sam" })).body.item.label_id).not.toBe(first.label_id);
  await app.close();
});

test("one labeller cannot give a row twice, a second one can, and a foreign header is refused", async () => {
  const path = join(SCRATCH, "labels.csv");
  const [row] = drawLabelQueue([evalRow(1)], { drawId: "d", scorer: LIVE, perDecile: 6 });
  const label = (labeller: string) => ({
    version: "2026-11-15" as const, label_id: row!.label_id, draw_id: "d", url_key: row!.url_key,
    source_url: row!.source_url, date: DAY, run_id: `${DAY}-1`, output_digest: row!.output_digest,
    summary_word_count: 90, source_seen_word_count: 900, scorer_version: LIVE, hhem_at_label: 0.91,
    band_at_label: "high" as const, verdict: "supported" as const, tag: "none" as const, labeller,
    labelled_at: `${DAY}T12:00:00Z`, seconds_spent: 45, note: null, extraction_suspect: null,
  });
  expect(await recordLabel(path, label("sam"))).toBe(1);
  expect(await recordLabel(path, label("sam"))).toBe(0);
  expect(await recordLabel(path, label("alex"))).toBe(1);
  expect((await readFile(path, "utf8")).split("\n")).toHaveLength(4);
  await writeFile(path, "label_id,labeller\n");
  await expect(recordLabel(path, label("sam"))).rejects.toThrow("does not have the label columns");
});

test("the draw module reaches no model and no scorer", async () => {
  const source = await readFile(join(CHECKOUT, "services", "label-items", "src", "draw-label-queue.ts"), "utf8");
  const imports = [...source.matchAll(/from "([^"]+)"/g)].map(match => match[1]);
  expect(imports).toEqual(["node:crypto", "@idhazh/common-contracts/schemas/eval-row"]);
});
