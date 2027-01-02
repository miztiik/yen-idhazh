/** Does a console band use the named committed evidence without writing it? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import { prepareConsoleBand } from "../src/prepare-console-band";

test("projects the newest named manifest and refuses unnamed legacy raw evidence", async () => {
  const root = await mkdtemp(join(tmpdir(), "console-band-"));
  const digestRoot = join(root, "digest");
  const stateRoot = join(root, "state");
  const day = join(digestRoot, "2026", "03", "12");
  const manifestPath = join(day, "run.json");
  const bandPath = join(digestRoot, "console", "band.json");
  const configRoot = resolve(import.meta.dir, "../../../config");
  const manifest = JSON.stringify({ date: "2026-03-12", runs: [{
    run_id: "2026-03-12-1", n: 1, started_at: "2026-03-12T00:00:00Z",
    completed_at: "2026-03-12T00:10:00Z", status: "completed",
    commit_sha: "a".repeat(40), runner: "runner", items_planned: 1,
    items_succeeded: 1, items_failed: 0, site_bytes: 100, site_files: 1,
  }] });
  const request = {
    digestRoot, stateRoot, configRoot, today: "2026-03-12", generatedAt: "2026-03-12T12:00:00Z",
    settings: { windowDays: 2, successFloorPct: 70, quarantineAfter: 2, reliabilityFloor: 0.5,
      minimumDecisions: 30, declineRateFloor: 0, declineRateCeiling: 1 },
    requiredFeedDays: 31,
    sources: [],
    compaction: { compactionLagDays: 0, rowsUncompacted: 0, coversThrough: "2026-03-12" },
  };
  try {
    await mkdir(day, { recursive: true });
    await mkdir(stateRoot);
    await writeFile(manifestPath, manifest);
    const prepared = await prepareConsoleBand(request);
    expect(prepared.band.verdict.date).toBe("2026-03-12");
    expect(prepared.band.covers_through).toBe("2026-03-12");
    expect(JSON.parse(prepared.json)).toEqual(prepared.band);
    expect(await readFile(manifestPath, "utf8")).toBe(manifest);
    await expect(stat(bandPath)).rejects.toMatchObject({ code: "ENOENT" });

    // Published counts come from the inventory, and the cut count from the newest day file.
    await mkdir(join(digestRoot, "2026", "03", "11"), { recursive: true });
    await writeFile(join(digestRoot, "2026", "03", "11", "run.json"),
      manifest.replaceAll("2026-03-12", "2026-03-11").replace("\"site_bytes\":100", "\"site_bytes\":40"));
    await writeFile(join(day, "digest.json"), JSON.stringify({
      date: "2026-03-12", generated_at: "2026-03-12T00:10:00Z", partial: false, items_planned: 1, items_failed: 0,
      runs: [{ n: 1, at: "2026-03-12T00:10:00Z", run_id: "2026-03-12-1", items_added: 1 }],
      verticals: [{ id: "ai", display_name: "AI", count: 1 }],
      items: [{
        item_id: "ai-01", vertical: "ai", title: "Headline", source_url: "https://example.test/article",
        source_id: "news", source_name: "News", band: "medium", summary: "A saved story.",
        truncated: true, introduced_by_run: 1,
      }],
    }));
    const entries = ["2026/03/11", "2026/03/12"].map(part => (
      { root: "public", path: `digest/${part}/digest.json`, bytes: 1, items: 1 }));
    await writeFile(join(digestRoot, "..", "publication.json"), JSON.stringify({
      ...PublicationInventoryDefaults, dates: ["2026-03-12", "2026-03-11"], entries, total_bytes: 2, total_items: 2,
    }));
    const counted = await prepareConsoleBand(request);
    expect(counted.band.size.measured_days).toBe(1);
    expect(counted.band.routes[1]?.worst).toBe("1 article read only in part");

    await mkdir(join(stateRoot, "raw", "feed-health"), { recursive: true });
    await expect(prepareConsoleBand(request)).rejects.toThrow("newest bounded raw days");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
