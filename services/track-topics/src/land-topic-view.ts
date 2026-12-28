/** How does a run's drafted view replace the committed one on main? */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { TOPIC_TREE_VIEW_PATH, TopicTreeViewSchema } from "@idhazh/common-contracts/schemas/topic-tree-view";
import { landCompletedMainBatch, type PushRetry, type SafePersistDataCommitter } from "@idhazh/data-delivery";
import { PIPELINE_NAME } from "./measure-topic-stage";
import { DRAFT_VIEW_FILE } from "./write-topic-tree-view";

/** The view's blob at the checked-out commit, or null before the first view. */
function baselineAt(root: string): { mode: "100644"; oid: string } | null {
  const listed = Bun.spawnSync(["git", "ls-tree", "HEAD", "--", TOPIC_TREE_VIEW_PATH], { cwd: root });
  if (listed.exitCode !== 0) throw new Error("The committed view could not be listed");
  const match = /^100644 blob ([0-9a-f]+)\t/.exec(listed.stdout.toString());
  return match === null ? null : { mode: "100644", oid: match[1]! };
}

/**
 * Lands on its own, after the ledger rows: a view another run replaced since this checkout is refused as stale,
 * and that must not hold back the rows.
 */
export async function landTopicView(input: {
  root: string;
  telemetryRoot: string;
  runId: string;
  head: string;
  committer: SafePersistDataCommitter;
  retry: PushRetry;
}) {
  let text: string;
  try {
    text = await readFile(join(input.telemetryRoot, DRAFT_VIEW_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const view = TopicTreeViewSchema.parse(JSON.parse(text));
  const staged = join(input.telemetryRoot, TOPIC_TREE_VIEW_PATH);
  await mkdir(dirname(staged), { recursive: true });
  await writeFile(staged, text);
  return landCompletedMainBatch({
    authority: {
      write_permissions: [TOPIC_TREE_VIEW_PATH], delete_permissions: [],
      committer: input.committer, retry: input.retry, task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: input.head,
      writes: [{
        path: TOPIC_TREE_VIEW_PATH, sha256: createHash("sha256").update(text).digest("hex"), immutable: false,
        baseline: baselineAt(input.root),
      }],
      deletions: [],
      message: `${PIPELINE_NAME}: run ${input.runId} view of ${view.days.at(-1)}`,
    },
  }, { repository: input.root, sourceRoot: input.telemetryRoot });
}
