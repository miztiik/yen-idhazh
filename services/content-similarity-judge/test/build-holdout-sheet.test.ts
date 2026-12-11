/** Verify holdout-sheet band arithmetic, bisection spread, published-tree refusal, and Parquet harvesting. */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify } from "csv-stringify/sync";
import {
  deriveHoldoutPairKey,
  deriveUrlKey,
  SimilarityHoldoutPairContract,
} from "@idhazh/common-contracts";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import {
  asHoldoutRows,
  bandOf,
  HOLDOUT_PRODUCER,
  runBuildHoldoutSheetCli,
  selectSheetPairs,
  type ResolvedHoldoutPair,
} from "../src/build-holdout-sheet-cli";
import { REPO_ROOT } from "../src/freeze-similarity-evaluation";

const LINE = 0.94;
const CORRIDOR = 0.02;

function makePair(score: number, key: string): ResolvedHoldoutPair {
  return {
    date: "2026-09-01",
    pair_key: key,
    score,
    cosine: score,
    headline: false,
    band: bandOf(score, LINE, CORRIDOR),
    left: {
      url: `https://left.test/${key}`,
      title: `Left ${key}`,
      summary: `Left summary ${key}.`,
      source: "left",
      date: "2026-09-01",
    },
    right: {
      url: `https://right.test/${key}`,
      title: `Right ${key}`,
      summary: `Right summary ${key}.`,
      source: "right",
      date: "2026-09-01",
    },
  };
}

test("corridor bands classify line and 1e-9 edge tolerance, round-robin bands, and spread outer bands", () => {
  // Exact line is ELIGIBLE (just-above), never refused.
  expect(bandOf(LINE, LINE, CORRIDOR)).toBe("just-above");
  // Binary float 0.94 + 0.02 > 0.96 stays inside corridor thanks to 1e-9 tolerance.
  expect(bandOf(LINE + CORRIDOR, LINE, CORRIDOR)).toBe("just-above");
  expect(bandOf(LINE - CORRIDOR, LINE, CORRIDOR)).toBe("just-below");
  expect(bandOf(LINE + CORRIDOR + 1e-6, LINE, CORRIDOR)).toBe("well-above");
  expect(bandOf(LINE - CORRIDOR - 1e-6, LINE, CORRIDOR)).toBe("well-below");

  // Round-robin represents every populated band before taking a second slot.
  const mixed = [makePair(0.945, "a1"), makePair(0.946, "a2"), makePair(0.935, "b1"), makePair(0.99, "c1")];
  const threeChosen = selectSheetPairs(mixed, { line: LINE, total: 3 });
  expect(new Set(threeChosen.map(p => p.band)).size).toBe(3);

  // Corridor bands order nearest-first; outer bands bisect across the full score span.
  const corridorOnly = [makePair(0.958, "far"), makePair(0.941, "near"), makePair(0.949, "mid")];
  expect(selectSheetPairs(corridorOnly, { line: LINE, total: 3 }).map(p => p.pair_key)).toEqual(["near", "mid", "far"]);

  const outerScores = [0.961, 0.962, 0.963, 0.964, 0.965, 0.966, 0.967, 0.99, 0.999];
  const outerPairs = outerScores.map((s, idx) => makePair(s, `w${String(idx).padStart(2, "0")}`));
  const spreadChosen = selectSheetPairs(outerPairs, { line: LINE, total: 7 });
  const span = Math.max(...spreadChosen.map(p => p.score)) - Math.min(...spreadChosen.map(p => p.score));
  expect(span).toBeGreaterThan(0.02);

  // Unlabelled pairs produce zero rows; whole drawn population preserves dropped-from-sheet marks.
  expect(asHoldoutRows([makePair(0.95, "a1")], {}, { labelledOn: "2026-09-19", labeller: "m" })).toEqual([]);
  const harvested = asHoldoutRows(
    [makePair(0.95, "kept"), makePair(0.93, "dropped")],
    { kept: true, dropped: false },
    { labelledOn: "2026-09-19", labeller: "a-judge" },
  );
  expect(harvested).toHaveLength(2);
  expect(harvested.find(r => r.same_story === false)?.note).toContain("a-judge at score 0.9300");
});

test("build-holdout-sheet-cli refuses published trees, writes ELIGIBLE sheet, and harvests readable Parquet via ledger-file-writer", async () => {
  const base = join(REPO_ROOT, "backend", "var");
  await mkdir(base, { recursive: true });
  const scratch = await mkdtemp(join(base, "holdout-sheet-test-"));
  try {
    // 1. Refuses frontend/public and frontend/build output paths.
    for (const forbidden of [
      join(REPO_ROOT, "frontend", "public", "sheet"),
      join(REPO_ROOT, "frontend", "build", "sheet"),
    ]) {
      const err: string[] = [];
      const code = await runBuildHoldoutSheetCli([
        "--draw-root", scratch,
        "--line", "0.85",
        "--draw", "draw.csv",
        "--day", "2026-09-01",
        "--out", forbidden,
      ], { stderr: text => err.push(text) });
      expect(code).toBe(2);
      expect(err.join("")).toContain("working artifact");
    }

    // 2. Write two published days + a draw CSV with cross-day and duplicate rows.
    const digestRoot = join(scratch, "digest");
    const urlA = "https://outlet-a.example/lake-rename";
    const urlB = "https://outlet-b.example/lake-reaction";
    const urlC = "https://outlet-c.example/bridge-open";
    const writeDay = async (day: string, items: object[]) => {
      const target = join(digestRoot, ...day.split("-"), "digest.json");
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, JSON.stringify({ date: day, items }));
    };
    await writeDay("2026-09-01", [
      { source_url: urlA, title: "Caf\u00e9 Lake renamed", summary: "Summary A.", source_name: "Outlet A" },
    ]);
    await writeDay("2026-09-02", [
      { source_url: urlB, title: "Province reacts \u2014 lake rename", summary: "Summary B.", source_name: "Outlet B" },
      { source_url: urlC, title: "Bridge opens downtown", summary: "Summary C.", source_name: "Outlet C" },
    ]);

    const keyAB = deriveHoldoutPairKey(urlA, urlB);
    const keyAC = deriveHoldoutPairKey(urlA, urlC);
    const drawRoot = join(scratch, "draws");
    await mkdir(join(drawRoot, "runs", "1"), { recursive: true });
    await writeFile(join(drawRoot, "runs/1/selection.csv"), stringify([
      {
        date: "2026-09-02",
        pair_key: keyAB,
        left_url_key: deriveUrlKey(urlA),
        right_url_key: deriveUrlKey(urlB),
        similarity_score: "0.855",
        cosine: "0.855",
        headline: "False",
      },
      {
        date: "2026-09-02",
        pair_key: keyAB,
        left_url_key: deriveUrlKey(urlA),
        right_url_key: deriveUrlKey(urlB),
        similarity_score: "0.855",
        cosine: "0.855",
        headline: "False",
      },
      {
        date: "2026-09-02",
        pair_key: keyAC,
        left_url_key: deriveUrlKey(urlA),
        right_url_key: deriveUrlKey(urlC),
        similarity_score: "0.790",
        cosine: "0.790",
        headline: "False",
      },
    ], { header: true }));

    const outDir = join(scratch, "sheet");
    const sheetLogs: string[] = [];
    const sheetExit = await runBuildHoldoutSheetCli([
      "--draw-root", drawRoot,
      "--digest-root", digestRoot,
      "--out", outDir,
      "--line", "0.85",
      "--total", "1",
      "--draw", "runs/1/selection.csv",
      "--day", "2026-09-01",
      "--day", "2026-09-02",
    ], { stderr: text => sheetLogs.push(text) });
    expect(sheetExit).toBe(0);

    const mdText = await readFile(join(outDir, "pairs.md"), "utf8");
    expect(mdText).toContain("ELIGIBLE to merge");
    expect(mdText).not.toContain("MERGED");
    expect(mdText).toContain("'already-drawn': 1");
    const jsonSheet = JSON.parse(await readFile(join(outDir, "pairs.json"), "utf8")) as { pairs: { pair_key: string }[] };
    expect(jsonSheet.pairs).toHaveLength(1);

    // 3. Quoted string booleans in label batch are rejected instead of coercing "false" -> true.
    await writeFile(join(outDir, "bad-labels.json"), JSON.stringify({ by_pair_key: { [keyAB]: "false" } }));
    const stateDir = join(scratch, "state");
    const badHarvestExit = await runBuildHoldoutSheetCli([
      "--draw-root", drawRoot,
      "--digest-root", digestRoot,
      "--out", outDir,
      "--state-root", stateDir,
      "--line", "0.85",
      "--draw", "runs/1/selection.csv",
      "--day", "2026-09-01",
      "--day", "2026-09-02",
      "--labels", "bad-labels.json",
      "--harvest",
      "--labeller", "human-reviewer",
      "--labelled-on", "2026-09-19",
      "--run-id", "2026-09-19-1",
      "--commit", "c".repeat(40),
    ], { stderr: () => {} });
    expect(badHarvestExit).toBe(2);

    // 4. Valid boolean batch harvests BOTH drawn pairs (even though sheet had --total 1) into Parquet.
    await writeFile(join(outDir, "labels-batch-01.json"), JSON.stringify({
      by_pair_key: {
        [keyAB]: false,
        [keyAC]: true,
      },
    }));
    const harvestLogs: string[] = [];
    const harvestExit = await runBuildHoldoutSheetCli([
      "--draw-root", drawRoot,
      "--digest-root", digestRoot,
      "--out", outDir,
      "--state-root", stateDir,
      "--line", "0.85",
      "--draw", "runs/1/selection.csv",
      "--day", "2026-09-01",
      "--day", "2026-09-02",
      "--labels", "labels-batch-01.json",
      "--harvest",
      "--labeller", "human-reviewer",
      "--labelled-on", "2026-09-19",
      "--run-id", "2026-09-19-1",
      "--commit", "c".repeat(40),
    ], { stderr: text => harvestLogs.push(text) });
    expect(harvestExit).toBe(0);
    expect(harvestLogs.join("")).toContain("harvested 2 labelled pairs");

    // Read back the persisted Parquet file via @idhazh/ledger-file-writer!
    const registration = {
      name: "holdout-pairs",
      family: "content-similarity-judge",
      lifecycle_status: "active" as const,
      grain: "raw-and-compact" as const,
      prefix: ["content-similarity-judge", "holdout-pairs"],
    };
    const checkedFiles = [];
    for await (const checked of readPrivateRawDay(stateDir, registration, "2026-09-19", SimilarityHoldoutPairContract)) {
      checkedFiles.push(checked);
    }
    expect(checkedFiles).toHaveLength(1);
    const persisted = checkedFiles[0]!;
    expect(persisted.envelope.writer).toBe("idhazh_typescript.ledger.parquet");
    expect(persisted.envelope.identity).toMatchObject({
      run_id: "2026-09-19-1",
      attempt: 1,
      job: "operator",
      shard: 0,
      producer: HOLDOUT_PRODUCER,
      git_sha: "c".repeat(40),
    });
    expect(persisted.rows).toHaveLength(2);
    const lakeRow = persisted.rows.find(entry => entry.row.right_url === urlB)?.row;
    expect(lakeRow).toMatchObject({
      left_date: "2026-09-01",
      right_date: "2026-09-02",
      left_title: "Cafe Lake renamed",
      right_title: "Province reacts - lake rename",
      same_story: false,
      marked_on: "2026-09-19",
      note: "human-reviewer at score 0.8550",
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
