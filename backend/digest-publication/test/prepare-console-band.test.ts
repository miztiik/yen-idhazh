/** Does a console band use the named committed evidence without writing it? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

    await mkdir(join(stateRoot, "raw", "feed-health"), { recursive: true });
    await expect(prepareConsoleBand(request)).rejects.toThrow("newest bounded raw days");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
