import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import { reportDigestTrial } from "../scripts/report-digest-trial";
import { admitDigestTrialRunner, digestTrialShardCommand } from "../scripts/run-digest-trial";
import { DigestTrialPolicySchema } from "../src/read-digest-trial-policy";

const policy = DigestTrialPolicySchema.parse({
  version: "2026-09-29", articles_a_dispatch: 1,
  candidates: Array.from({ length: 20 }, (_unused, index) => ({
    url: `https://example.com/page-${index}`, source_id: `feed-${index}`, title: `Page ${index}`,
  })),
  test_cases: [{ id: "summarizes", enabled: true }, { id: "stops", enabled: true }],
});
const itemId = "2026-12-18-0001";
const generated = "2026-12-18T12:00:00Z";

test("a shard runs the trial Work command, scoring only when the dispatch asks", () => {
  const command = (faithfulness: "true" | "false") => digestTrialShardCommand("summarizes", 3, {
    RUN_DATE: "2026-12-18", DISPATCH_COUNT: 5, FAITHFULNESS: faithfulness,
  });
  expect(command("false").slice(-2)).toEqual(["--faithfulness", "false"]);
  expect(command("true").slice(-2)).toEqual(["--faithfulness", "true"]);
  expect(command("true")).toContain("trial");
});

test("a runner without the plan's selected articles is refused before a model server starts", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-trial-runner-"));
  try {
    await expect(admitDigestTrialRunner(root, policy, "summarizes", {
      RUN_DATE: "2026-12-18", RUNNER: 0, DISPATCH_COUNT: 1, FAITHFULNESS: "false",
    })).rejects.toThrow("selected-articles.json");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("the report reads each drawn article by name and fails a case with no summary", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-trial-report-"));
  const file = async (testCase: string, suffix: string, value: unknown) => {
    const items = join(root, "backend", "var", "test-cases", testCase, "run", "items");
    await mkdir(items, { recursive: true });
    await writeFile(join(items, `${itemId}${suffix}`), JSON.stringify(value));
  };
  const health = (outcome: "ok" | "failed") => ({
    date: "2026-12-18", run_id: "2026-12-18-1", item_id: itemId, url_key: "a".repeat(64),
    canonical_url: "https://example.com/a", source_id: "news-feed", vertical: null,
    stage: outcome === "ok" ? "publish" : "summarize", outcome,
    code: outcome === "ok" ? null : "model_timed_out", item_total_ms: 2500,
  });
  try {
    for (const testCase of ["summarizes", "stops"]) await file(testCase, ".article.json", {});
    await file("summarizes", ".summary.json", {
      item_id: itemId, url_key: "a".repeat(64), title: "Headline", summary: "A summary.",
      output_digest: deriveSummaryOutputDigest("A summary.", "Headline"), model_id: "model-a",
      generated_at: generated, status: "ok",
    });
    await file("summarizes", ".health.json", health("ok"));
    await file("stops", ".health.json", health("failed"));

    const { markdown, unsummarized } = await reportDigestTrial(root, policy, [itemId]);
    expect(unsummarized).toEqual(["stops"]);
    expect(markdown).toContain("| summarizes | 1 | 1 | 2 | - |");
    expect(markdown).toContain(`| stops | 1 | 0 | 2 | ${itemId}:model_timed_out |`);
  } finally { await rm(root, { recursive: true, force: true }); }
});
