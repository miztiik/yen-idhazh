/** How does a placement run's hot list reach main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { HotStoriesSchema } from "@idhazh/common-contracts";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { loadTrackTopicsSettings } from "./declare-topic-settings";
import { PIPELINE_NAME } from "./measure-topic-stage";
import { publishedHotStoriesPath, readHotStories } from "./write-hot-stories";

/** Replaces the committed list with the run's own, unless that one was counted later; nothing without a run's list. */
export async function landHotStories(input: { root: string; sourceRoot: string; runId: string }) {
  const path = publishedHotStoriesPath(await loadTrackTopicsSettings(input.root));
  let bytes: Buffer;
  try {
    bytes = await readFile(join(input.sourceRoot, path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const list = HotStoriesSchema.parse(JSON.parse(bytes.toString("utf8")));
  // A re-run checks out the newest main, whose list may be newer than the one this run ranked. A list that lands
  // after this checkout changes the baseline, so the landing below refuses it too.
  const published = await readHotStories(input.root, path);
  if (published !== null && Date.parse(published.counted_at) > Date.parse(list.counted_at)) {
    return { status: "newer-on-main" as const };
  }
  const readConfig = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(join(input.root, "config", name), "utf8"));
  const git = (args: string[]) => Bun.spawnSync(["git", ...args], { cwd: input.root });
  const head = git(["rev-parse", "HEAD"]).stdout.toString().trim();
  const held = git(["rev-parse", "--verify", "--quiet", `${head}:${path}`]);
  process.env.GIT_NO_LAZY_FETCH = "1";
  return landCompletedMainBatch({
    authority: {
      write_permissions: [path],
      delete_permissions: [],
      committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
      retry: PushRetrySchema.parse(await readConfig("push-retry.json")),
      task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: head,
      writes: [{
        path, sha256: createHash("sha256").update(bytes).digest("hex"), immutable: false,
        baseline: held.exitCode === 0 ? { mode: "100644", oid: held.stdout.toString().trim() } : null,
      }],
      deletions: [],
      message: `${PIPELINE_NAME}: publish the hot stories counted ${list.counted_at} (run ${input.runId})`,
    },
  }, { repository: input.root, sourceRoot: input.sourceRoot });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
  const result = await landHotStories({
    root: process.cwd(),
    sourceRoot: resolve(process.cwd(), values.out ?? "backend/var/track-topics/run", "hot"),
    runId: process.env.GITHUB_RUN_ID ?? "local",
  });
  process.stdout.write(`${JSON.stringify(result ?? { status: "no-list" })}\n`);
  if (result !== null && !["landed", "already-on-main", "no-changes", "newer-on-main"].includes(result.status)) {
    process.exitCode = 1;
  }
}
