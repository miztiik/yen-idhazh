/** How are this repository's story-facts artifacts listed and downloaded through the GitHub CLI? */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);
const NAME = /^story-facts-\d+-\d+-\d+$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PAGE_SIZE = 100;
const MAX_PAGES = 200;
const MAX_REPLY_BYTES = 16 * 1024 * 1024;

export type FactArtifact = { id: number; name: string; run_id: number; created_at: string };
export type FactArtifactSource = {
  /** Unexpired story-facts artifacts this repository's own runs on the trusted branch made since `since`. */
  list: (since: string, signal: AbortSignal) => Promise<FactArtifact[]>;
  /** Puts the artifact's files in `directory`. */
  download: (artifact: FactArtifact, directory: string, signal: AbortSignal) => Promise<void>;
};

const ListingSchema = z.object({
  artifacts: z.array(z.object({
    id: z.int().positive(), name: z.string(), expired: z.boolean(), created_at: z.iso.datetime({ offset: true }),
    workflow_run: z.object({
      id: z.int().positive(), repository_id: z.int(), head_repository_id: z.int(), head_branch: z.string(),
    }).nullable(),
  })),
});

export function callFactArtifacts(input: {
  repository: string;
  branch: string;
  gh?: (args: string[], signal: AbortSignal) => Promise<string>;
}): FactArtifactSource {
  const { repository, branch } = input;
  if (!REPOSITORY.test(repository)) throw new Error("The repository is not owner/name");
  const gh = input.gh ?? (async (args: string[], signal: AbortSignal) =>
    (await run("gh", args, { encoding: "utf8", maxBuffer: MAX_REPLY_BYTES, signal })).stdout);
  return {
    async list(since, signal) {
      const floor = Date.parse(since);
      const found: FactArtifact[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const reply = ListingSchema.parse(JSON.parse(await gh(
          ["api", `repos/${repository}/actions/artifacts?per_page=${PAGE_SIZE}&page=${page}`], signal)));
        for (const artifact of reply.artifacts) {
          const source = artifact.workflow_run;
          // A fork's run can upload any name, so only this repository's own runs on the trusted branch count.
          if (artifact.expired || !NAME.test(artifact.name) || source === null
            || source.head_repository_id !== source.repository_id || source.head_branch !== branch
            || Date.parse(artifact.created_at) < floor) continue;
          found.push({ id: artifact.id, name: artifact.name, run_id: source.id, created_at: artifact.created_at });
        }
        // Artifacts are listed newest first.
        if (reply.artifacts.length < PAGE_SIZE || Date.parse(reply.artifacts.at(-1)!.created_at) < floor) return found;
      }
      throw new Error("Too many artifacts to list within the lookback");
    },
    async download(artifact, directory, signal) {
      await gh(["run", "download", String(artifact.run_id), "--repo", repository,
        "--name", artifact.name, "--dir", directory], signal);
    },
  };
}
