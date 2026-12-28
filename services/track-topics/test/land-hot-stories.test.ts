/** A placement run's hot list lands on main, replaces the last one, and a run without a list lands nothing. */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { git } from "../../../packages/data-delivery/test/git-fixture";
import { NO_EVIDENCE } from "../src/open-pill-gate";
import { landHotStories } from "../src/land-hot-stories";
import { composeHotStories, writeHotStories } from "../src/write-hot-stories";

const root = join(import.meta.dir, "../../..");
const PATH = "frontend/public/topics/hot-stories.json";

test("each run's list replaces the one on main, an older one never does, and a run without one lands nothing", async () => {
  const scratch = join(root, `backend/var/track-topics/test-land-${randomUUID()}`);
  const [origin, work, out] = [join(scratch, "origin.git"), join(scratch, "work"), join(scratch, "hot")];
  try {
    await mkdir(scratch, { recursive: true });
    await git(scratch, ["init", "--bare", "--initial-branch=main", origin]);
    await git(scratch, ["clone", origin, work]);
    await mkdir(join(work, "config"), { recursive: true });
    for (const name of ["track-topics.json", "data-delivery.json", "push-retry.json"]) {
      await copyFile(join(root, "config", name), join(work, "config", name));
    }
    await git(work, ["add", "--", "config"]);
    await git(work, ["commit", "-m", "seed config"]);
    await git(work, ["push", "origin", "HEAD:refs/heads/main"]);
    expect(await landHotStories({ root: work, sourceRoot: out, runId: "1" })).toBeNull();

    for (const hour of [1, 2]) {
      const list = composeHotStories({
        ranking: { entries: [], stories: [] }, gate: NO_EVIDENCE.gate,
        countedAt: new Date(`2026-12-27T0${hour}:00:00Z`), staleAfterHours: 12,
      });
      await writeHotStories(out, PATH, list);
      expect(await landHotStories({ root: work, sourceRoot: out, runId: `${hour}` })).toMatchObject({ status: "landed" });
      await git(work, ["pull", "--ff-only", "origin", "main"]);
      expect(JSON.parse(await git(work, ["--git-dir", origin, "show", `main:${PATH}`]))).toEqual(list);
    }
    // A re-run of an older placement checks out main's newer list, and must leave it there.
    const older = composeHotStories({
      ranking: { entries: [], stories: [] }, gate: NO_EVIDENCE.gate,
      countedAt: new Date("2026-12-27T01:00:00Z"), staleAfterHours: 12,
    });
    await writeHotStories(out, PATH, older);
    expect(await landHotStories({ root: work, sourceRoot: out, runId: "1" })).toEqual({ status: "newer-on-main" });
    expect(JSON.parse(await git(work, ["--git-dir", origin, "show", `main:${PATH}`])))
      .toMatchObject({ counted_at: "2026-12-27T02:00:00.000Z" });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 120_000);
