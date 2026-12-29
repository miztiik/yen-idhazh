/** How does a test build a checkout with a bare origin, the committed settings and real ledger files? */
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  COMPACT_INDEX_VERSION, createCandidateId, deriveUrlKey, FeedHealthStateRowContract,
  FeedHealthStateRowSchema, RejectedArticleRowContract, RejectedArticleRowSchema, StrictPublishedRowContract,
} from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { LedgerRowContract } from "@idhazh/ledger-file-writer";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { writeOlderFeedHealth } from "../../../packages/ledger-file-writer/test/write-older-feed-health";
import { loadLiveConfig } from "../src/load-live-config";
import { readLiveSettings } from "../src/read-live-settings";
import { createGitRunner } from "../src/run-git";

export const config = await loadLiveConfig(new URL("../../../config/live-telemetry.json", import.meta.url));
const SEEDED = ["ledgers.json", "idhazh.json", "data-delivery.json", "push-retry.json", "live-telemetry.json"];
const folders: string[] = [];

export async function removeRepositories(): Promise<void> {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
}

export async function git(root: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn(["git", "-C", root,
    "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
  { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  return stdout.trim();
}

export async function liveRepository(options: { defaultBranch?: string; liveBranch?: string } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "live-telemetry-test-"));
  folders.push(folder);
  const origin = join(folder, "origin.git");
  const work = join(folder, "work");
  const defaultBranch = options.defaultBranch ?? "main";
  await git(folder, "init", "--quiet", "--bare", "-b", defaultBranch, origin);
  await git(folder, "clone", "--quiet", origin, work);
  await mkdir(join(work, "config"), { recursive: true });
  for (const name of SEEDED) await copyFile(new URL(`../../../config/${name}`, import.meta.url), join(work, "config", name));
  if (options.liveBranch !== undefined) {
    const path = join(work, "config", "idhazh.json");
    const settings = await Bun.file(path).json() as { ledger: { live_branch: string } };
    settings.ledger.live_branch = options.liveBranch;
    await Bun.write(path, JSON.stringify(settings));
  }
  await commitAndPush(work, ["config"], defaultBranch);
  return {
    folder, origin, work,
    /** Reads the bare origin, which `safe.bareRepository=explicit` only allows by name. */
    bare: (...args: string[]) => git(folder, "--git-dir", origin, ...args),
    /** Clones main as a workflow job would, with one commit of history. */
    async clone(name: string): Promise<string> {
      const path = join(folder, name);
      await git(folder, "clone", "--quiet", "--depth=1", pathToFileURL(origin).href, path);
      return path;
    },
  };
}

export async function commitAndPush(work: string, paths: readonly string[], branch = "main"): Promise<void> {
  await git(work, "add", "--", ...paths);
  await git(work, "commit", "--quiet", "-m", "test inputs");
  await git(work, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
}

export const gitRunner = (root: string) => createGitRunner({ root, timeoutMs: config.git_timeout_ms });

async function writeRaw<Row extends object>(
  work: string, ledger: string, day: string, rowContract: LedgerRowContract<Row>, rows: readonly Row[],
  writerContext?: WriterIdentity,
): Promise<string> {
  const settings = await readLiveSettings(work);
  const entry = settings.ledgers.find(each => each.registration.name === ledger)!;
  const written = await persistLedger({
    ledger, rowContract, outputRoot: join(work, "state"), registryEntry: entry.registration,
    ledgerSettings: settings.writer, period: { tier: "raw", covers: day }, rows,
    ...(writerContext === undefined ? {} : { writerContext }),
  });
  return `state/${written.files[0]!.path}`;
}

export function writePublished(work: string, day: string, item: string): Promise<string> {
  const row = { url_key: deriveUrlKey(`https://example.com/${item}`), published_on: day, item_id: item };
  return writeRaw(work, "published", day, StrictPublishedRowContract, [StrictPublishedRowContract.schema.parse(row)], {
    run_id: `${day}-1`, attempt: 1, job: "assemble", pipeline_name: null, task_name: null, shard: 0,
    producer: "assemble", git_sha: "b".repeat(40),
  });
}

export function writeRejected(work: string, day: string): Promise<string> {
  return writeRaw(work, "rejected-articles", day, RejectedArticleRowContract, [RejectedArticleRowSchema.parse({
    run_id: `${day}-1`, attempt: 1, date: day, candidate_id: createCandidateId(),
    url_key: deriveUrlKey("https://example.com/refused"), feed_id: "fixture-feed", stage: "harvest-feeds",
    reason_code: "EXTRACT_EMPTY", freshness_cutoff_at: null, http_status: 200,
  })]);
}

export async function writeFeedHealth(
  work: string, day: string, feedId: string, rowVersion: string = FeedHealthStateRowContract.schemaVersion,
): Promise<string> {
  const settings = await readLiveSettings(work);
  const ledger = settings.ledgers.find(entry => entry.registration.name === "feed-health-state")!;
  if (rowVersion !== FeedHealthStateRowContract.schemaVersion) {
    return writeOlderFeedHealth(work, day, feedId, ledger.registration.prefix, settings.writer.compression_raw, rowVersion);
  }
  const seed = plannerRecordings(day).find(entry => entry.name === "feed-health-state")!.row;
  const row = FeedHealthStateRowSchema.parse({
    ...seed, feed_id: feedId,
    publisher_id: `${feedId}-publisher`,
    article_request_outcomes: [{ http_status: 403, failure_code: "http", count: 1 }],
  });
  const raw = await persistLedger({
    ledger: "feed-health-state", rowContract: FeedHealthStateRowContract,
    outputRoot: join(work, "state"), rows: [row], registryEntry: ledger.registration,
    ledgerSettings: settings.writer, period: { tier: "raw", covers: day },
  });
  return `state/${raw.files[0]!.path}`;
}

export async function writeDailyIndex(work: string, ledger: string, days: readonly string[]): Promise<string> {
  const path = `state/compact/${ledger}/index/daily.json`;
  await mkdir(dirname(join(work, path)), { recursive: true });
  await Bun.write(join(work, path), JSON.stringify({
    version: COMPACT_INDEX_VERSION, ledger, period: "daily", coverage: [], expired_through: null,
    entries: days.map(covers => ({ covers, rows: 1, bytes: 128, state: "packed", lost_days: [], set_aside: 0 })),
  }));
  return path;
}
