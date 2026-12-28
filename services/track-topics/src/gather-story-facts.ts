/** Which story facts have the digest runs uploaded that no published snapshot has taken yet? */
import { readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { STORY_FACTS_FILENAME, StoryFactsSchema, type StoryFacts } from "@idhazh/common-contracts";
import { z } from "zod";
import type { GhRun } from "./call-github-cli";
import type { TopicFactSettings } from "./declare-fact-settings";

// The digest workflows name each shard's artifact by run, attempt and shard.
const ARTIFACT_NAME = /^story-facts-\d+-\d+-\d+$/;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DOWNLOADS_AT_ONCE = 4;
/** A run uploads about 140 artifacts, so ten pages of 100 hold any run. */
const MAX_PAGES = 10;

const RunsSchema = z.array(z.object({ id: z.int().positive(), repository: z.string().nullable() }));
const ArtifactsSchema = z.object({
  total: z.int().nonnegative(),
  artifacts: z.array(z.object({ id: z.int().positive(), name: z.string(), expired: z.boolean() })),
});

type Artifact = { id: number; name: string; runId: number };

export type GatheredFacts = {
  /** The newest line of each story in the artifacts read. */
  stories: ReadonlyMap<string, StoryFacts>;
  /** Each artifact read, with the stories its lines state. */
  artifacts: ReadonlyMap<number, readonly string[]>;
  /** Every facts artifact still listed. */
  listed: readonly number[];
  /** False when a listing failed, so no consumed artifact may be forgotten. */
  complete: boolean;
  /** Lines that broke the contract, and artifacts that did not download. */
  rejected: number;
  failed: number;
};

export type GatherInput = {
  run: GhRun;
  repository: string;
  settings: TopicFactSettings;
  /** Where the artifacts land, one folder each. */
  directory: string;
  consumed: readonly number[];
  /** When the loaded snapshot was published; null for an empty start. */
  publishedAt: string | null;
  now: Date;
};

/** Looks back to the overlap before the loaded snapshot, never past what the digest workflows keep. */
export function factsSince(settings: TopicFactSettings, publishedAt: string | null, now: Date): Date {
  const oldest = now.getTime() - settings.retention_days * DAY_MS;
  const base = publishedAt === null ? oldest : Date.parse(publishedAt) - settings.overlap_hours * HOUR_MS;
  return new Date(Math.max(oldest, base));
}

async function readAnswer<Schema extends z.ZodType>(run: GhRun, args: string[], schema: Schema): Promise<z.infer<Schema>> {
  const done = await run(args);
  if (done.code !== 0) {
    throw new Error(`gh answered ${/\(HTTP (\d{3})\)/.exec(done.stderr)?.[1] ?? `exit ${done.code}`}`);
  }
  return schema.parse(JSON.parse(done.stdout));
}

/** The facts artifacts of the main branch's digest runs since `since`. */
async function listArtifacts(input: GatherInput, since: Date): Promise<{ found: Artifact[]; complete: boolean }> {
  const { run, repository, settings } = input;
  const found: Artifact[] = [];
  let complete = true;
  for (const workflow of settings.workflows) {
    try {
      const runs = await readAnswer(run, [
        "api", `repos/${repository}/actions/workflows/${workflow}/runs`, "--method", "GET", "-f", "branch=main",
        "-f", `created=>=${since.toISOString().slice(0, 19)}Z`, "-f", "per_page=100",
        "--jq", "[.workflow_runs[] | {id, repository: .head_repository.full_name}]",
      ], RunsSchema);
      // A fork's branch can also be named main.
      for (const { id } of runs.filter(one => one.repository === repository)) {
        let seen = 0;
        for (let page = 1; page <= MAX_PAGES; page++) {
          const answer = await readAnswer(run, [
            "api", `repos/${repository}/actions/runs/${id}/artifacts?per_page=100&page=${page}`,
            "--jq", "{total: .total_count, artifacts: [.artifacts[] | {id, name, expired}]}",
          ], ArtifactsSchema);
          seen += answer.artifacts.length;
          found.push(...answer.artifacts.filter(one => !one.expired && ARTIFACT_NAME.test(one.name))
            .map(one => ({ id: one.id, name: one.name, runId: id })));
          if (answer.artifacts.length === 0 || seen >= answer.total) break;
        }
      }
    } catch {
      complete = false;
    }
  }
  return { found, complete };
}

async function readLines(input: GatherInput, artifact: Artifact): Promise<string[] | null> {
  const directory = join(input.directory, String(artifact.id));
  await rm(directory, { recursive: true, force: true });
  const done = await input.run([
    "run", "download", String(artifact.runId), "--repo", input.repository, "--name", artifact.name, "--dir", directory,
  ]);
  if (done.code !== 0) return null;
  const file = join(directory, STORY_FACTS_FILENAME);
  try {
    if ((await stat(file)).size > input.settings.max_file_bytes) return null;
    return (await readFile(file, "utf8")).split("\n").filter(line => line.trim() !== "");
  } catch {
    return null;
  }
}

function parseLine(line: string): StoryFacts | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  return StoryFactsSchema.safeParse(value).data ?? null;
}

export async function gatherStoryFacts(input: GatherInput): Promise<GatheredFacts> {
  const { found, complete } = await listArtifacts(input, factsSince(input.settings, input.publishedAt, input.now));
  const consumed = new Set(input.consumed);
  // Newest first under the cap, so this run's arrivals are read; then oldest first, so a later line wins.
  const unread = found.filter(one => !consumed.has(one.id)).sort((a, b) => b.id - a.id)
    .slice(0, input.settings.max_artifacts).reverse();
  const stories = new Map<string, StoryFacts>();
  const artifacts = new Map<number, string[]>();
  let rejected = 0, failed = 0;
  for (let at = 0; at < unread.length; at += DOWNLOADS_AT_ONCE) {
    const batch = unread.slice(at, at + DOWNLOADS_AT_ONCE);
    const read = await Promise.all(batch.map(artifact => readLines(input, artifact)));
    for (const [index, lines] of read.entries()) {
      if (lines === null) {
        failed += 1;
        continue;
      }
      const parsed = lines.flatMap(line => parseLine(line) ?? []);
      rejected += lines.length - parsed.length;
      // Lines all of another contract are left for a run that reads them.
      if (lines.length > 0 && parsed.length === 0) continue;
      artifacts.set(batch[index]!.id, parsed.map(one => one.story_key));
      for (const one of parsed) stories.set(one.story_key, one);
    }
  }
  return { stories, artifacts, listed: found.map(one => one.id), complete, rejected, failed };
}
