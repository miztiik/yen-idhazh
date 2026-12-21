import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import {
  buildDigestVisualMarks,
  previousDigestVisualHistoryDays,
  readDigestVisualHistory,
} from "../src/read-digest-visual-history";

function row(day: string, marks: number, outcome: "ok" | "failed" = "ok") {
  const url = `https://example.test/${day}-${marks}`;
  const urlKey = deriveUrlKey(url);
  return ItemHealthRowSchema.parse({
    date: day, run_id: `${day}-1`, item_id: deriveDigestItemId(urlKey),
    url_key: urlKey, canonical_url: url, source_id: "feed", vertical: null,
    stage: "publish", outcome, code: outcome === "failed" ? "unknown" : null,
    detail: outcome === "failed" ? "Recorded failure" : null,
    planned_type: "bar", rendered_type: "bar",
    downgrade_depth: 0, marks, item_ended_at: `${day}T12:00:00Z`,
  });
}

test("visual populations use recent successful undowngraded marks only", () => {
  expect(previousDigestVisualHistoryDays("2026-12-19", 2)).toEqual(["2026-12-18", "2026-12-17"]);
  const changed = ItemHealthRowSchema.parse({
    ...row("2026-12-18", 10), rendered_type: "dot", downgrade_depth: 1,
  });
  expect(buildDigestVisualMarks([
    row("2026-12-17", 4), row("2026-12-18", 5), row("2026-12-18", 6, "failed"), changed,
  ], 1)).toEqual({ bar: [5] });
});

test("enabled visual history reads one validated private input and rejects missing or out-of-range data", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-visual-history-"));
  const path = "visual-history.json";
  const visuals = { downgrade_enabled: true, downgrade_lookback_days: 2, downgrade_max_samples_per_type: 2 };
  try {
    await writeFile(join(root, path), JSON.stringify([row("2026-12-18", 5)]));
    const input = { root, visualHistoryPath: path, on: "2026-12-19", visuals };
    expect(await readDigestVisualHistory(input)).toEqual({ bar: [5] });
    await writeFile(join(root, path), JSON.stringify([]));
    expect(await readDigestVisualHistory(input)).toEqual({});
    await writeFile(join(root, path), JSON.stringify([row("2026-12-19", 5)]));
    await expect(readDigestVisualHistory(input)).rejects.toThrow("outside the configured lookback");
    await writeFile(join(root, path), "{\"invalid\":true}");
    await expect(readDigestVisualHistory(input)).rejects.toThrow();
    await expect(readDigestVisualHistory({ ...input, visualHistoryPath: "../history.json" })).rejects.toThrow();
    await expect(readDigestVisualHistory({ ...input, visualHistoryPath: undefined })).rejects.toThrow("requires");
    expect(await readDigestVisualHistory({
      ...input, visualHistoryPath: undefined, visuals: { ...visuals, downgrade_enabled: false },
    })).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
