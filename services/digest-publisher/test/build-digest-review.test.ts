import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { deriveVisualId, VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { buildDigestReview } from "../src/build-digest-review";

const fixtures = new URL("../../../tests/fixtures/contracts/", import.meta.url);

test("review uses named decisions, copies chart bytes, escapes labels and caps the actual artifact", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-review-"));
  try {
    const version = DigestDaySchema.parse(await Bun.file(new URL("digest-day/two-runs.json", fixtures)).json());
    const date = version.date;
    const when = `${date}T08:00:00Z`;
    const dayDir = join(root, "frontend", "public", "digest", ...date.split("-"));
    const path = `digest/${date.replaceAll("-", "/")}/ai-01.json`;
    const items = Array.from({ length: 16 }, (_, index) => {
      const item_id = `ai-${String(index + 1).padStart(2, "0")}`;
      const visual = index === 0 ? { kind: "chart", state: "rendered", data_path: path, alt: "Comparison" } : null;
      return { ...version.items[0]!, item_id, title: index === 0 ? "<b>headline</b> & detail"
        : "A long title for the bounded review. ".repeat(8), vertical: "ai", visual, introduced_by_run: 1 };
    });
    const day = DigestDaySchema.parse({
      ...version, items, runs: [{ n: 1, at: when, items_added: items.length }], items_planned: items.length,
      items_failed: 0, partial: false, verticals: [{ id: "ai", display_name: "AI", count: items.length }],
      leads: [], embeddings: null,
    });
    const workspace = "backend/var/assemble";
    const worker = join(root, "backend", "var", "run", date, "items");
    await mkdir(worker, { recursive: true });
    await mkdir(dayDir, { recursive: true });
    await writeFile(join(dayDir, "digest.json"), JSON.stringify(day));
    const data = { ...await Bun.file(new URL("visual-data/bars-from-the-committed-plan.json", fixtures)).json(), item_id: "ai-01" };
    const chart = Buffer.from(JSON.stringify(data));
    await writeFile(join(dayDir, "ai-01.json"), chart);
    const visualFor = (item_id: string, index: number) => VisualDecisionSchema.parse({
      item_id, url_key: "a".repeat(64), model_id: "model", decided_at: when,
      ...(index === 0 ? { kind: "chart", visual_state: "rendered", data_path: path, spec: JSON.stringify(data) }
        : { kind: "none", drafted_chart: index === 1, none_reason: index === 1 ? "validation_failed" : "not_reachable" }),
    });
    for (const [index, item] of items.entries()) {
      await writeFile(join(worker, `${item.item_id}.visual.json`), JSON.stringify(visualFor(item.item_id, index)));
    }
    // Not named by the published day. Opening it would fail the review.
    await writeFile(join(worker, "ai-99.visual.json"), "{");
    const budgetBytes = 8_000;
    const input = { root, date, budgetBytes, limits: { maxMembers: 50, maxFileBytes: 100_000, maxTotalBytes: 200_000 },
      signal: new AbortController().signal };
    const queue = await buildDigestReview(input);
    expect(queue.census).toMatchObject([{ seen: 1, kept: 1 }, { seen: 1, kept: 1 }, { seen: 14 }]);
    expect(queue.census[2]!.kept).toBeGreaterThan(0);
    expect(queue.census[2]!.kept).toBeLessThan(14);
    expect(queue.rows[0]).toMatchObject({ visual_id: deriveVisualId(visualFor("ai-01", 0)),
      asset_relpath: "assets/ai-01.json" });
    const out = join(root, "backend", "var", "review", date);
    const [sheet, savedChart, savedQueue] = await Promise.all([
      readFile(join(out, "index.html")), readFile(join(out, "assets", "ai-01.json")), readFile(join(out, "queue.json")),
    ]);
    expect(sheet.toString()).toContain("&lt;b&gt;headline&lt;/b&gt; &amp; detail");
    expect(sheet.toString()).not.toContain("<b>headline</b>");
    expect(savedChart).toEqual(chart);
    expect(queue.bytes_written).toBe(sheet.byteLength + savedChart.byteLength);
    expect(queue.bytes_written + savedQueue.byteLength).toBeLessThanOrEqual(budgetBytes);
    expect(await readFile(join(dayDir, "digest.json"), "utf8")).toBe(JSON.stringify(day));
    await expect(buildDigestReview({ ...input, current: { workspace, dispatchCount: 1 } })).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
