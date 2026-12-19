/** Does the publisher read only validated day evidence from the fetched base? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { readPublisherDayBase } from "../src/read-publisher-day-base";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads the complete base and rejects a fragment with a foreign name", async () => {
  const root = await mkdtemp(join(process.cwd(), "publisher-day-test-"));
  const repo = join(root, "repo");
  const snapshots: PublisherBaseSnapshot[] = [];
  const date = "2026-03-12";
  const at = `${date}T12:00:00Z`;
  const runId = `${date}-1`;
  try {
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", join(root, "origin.git"));
    const dayPath = join(repo, "digest", "2026", "03", "12");
    const fragmentPath = join(repo, "state", "digest-fragments", "2026", "03", "12");
    await mkdir(dayPath, { recursive: true });
    await mkdir(fragmentPath, { recursive: true });
    await writeFile(join(dayPath, "digest.json"), JSON.stringify({
      date, generated_at: at, partial: false, items_planned: 0, items_failed: 0,
      retention_window_months: -1,
      runs: [{ n: 1, at, completed_at: at, run_id: runId, items_added: 0 }],
      items: [], leads: [], embeddings: null,
    }));
    await writeFile(join(dayPath, "run.json"), JSON.stringify({ date, runs: [{
      run_id: runId, n: 1, started_at: at, completed_at: at, status: "completed",
      commit_sha: "a".repeat(40), runner: "runner", items_planned: 0,
      items_succeeded: 0, items_failed: 0, site_bytes: 100, site_files: 1,
    }] }));
    const fragment = JSON.stringify({
      date, run_id: runId, completed_at: at, items: [], verticals: null,
      items_planned: 0, failed_item_ids: [], embeddings: null,
    });
    await writeFile(join(fragmentPath, `${runId}.json`), fragment);
    git(repo, "add", "digest", "state");
    git(repo, "commit", "-m", "day");
    git(repo, "push", "origin", "main");
    async function snapshot() {
      const value = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: root, control: { deadline: performance.now() + 60_000 },
        limits: { maxFiles: 20, maxFileBytes: 100_000, maxTotalBytes: 200_000 },
      });
      snapshots.push(value);
      return value;
    }
    const first = await snapshot();
    const input = { date, digestRoot: "digest", fragmentsRoot: "state/digest-fragments" };
    const result = await readPublisherDayBase({ ...input, snapshot: first });
    expect(result.day?.date).toBe(date);
    expect(result.manifest?.runs[0]?.run_id).toBe(runId);
    expect(result.fragments.map(row => row.run_id)).toEqual([runId]);
    expect(JSON.parse(result.manifestJson!).runs[0].run_id).toBe(runId);

    await writeFile(join(fragmentPath, `${date}-2.json`), fragment);
    git(repo, "add", "state");
    git(repo, "commit", "-m", "foreign fragment");
    git(repo, "push", "origin", "main");
    const next = await snapshot();
    await expect(readPublisherDayBase({ ...input, snapshot: next })).rejects.toThrow("fragment identity");
    expect((await readPublisherDayBase({ ...input, snapshot: first })).fragments).toHaveLength(1);

    git(repo, "rm", "digest/2026/03/12/run.json");
    git(repo, "commit", "-m", "incomplete day");
    git(repo, "push", "origin", "main");
    const incomplete = await snapshot();
    await expect(readPublisherDayBase({ ...input, snapshot: incomplete })).rejects.toThrow("must both exist");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
