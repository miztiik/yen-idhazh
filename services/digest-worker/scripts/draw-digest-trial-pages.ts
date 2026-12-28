/**
 * Which pages does this dispatch read?
 *
 * The draw is made once, seeded from the run id GitHub allocated, so two dispatches read different
 * pages and the log says which. A page's rank is its position in the draw; nothing a page says
 * passes through here, because the address, headline and feed are the config's.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { CommitShaSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { GivenPagesRequestSchema } from "../../feed-ingest-plan/src/declare-given-pages-request";
import { countDigestTrialShards } from "../src/derive-digest-trial-matrix";
import { readDigestTrialPolicy, type DigestTrialPolicy } from "../src/read-digest-trial-policy";

/** The plan step names the same path, because a workflow cannot import it. */
export const GIVEN_PAGES_REQUEST_FILE = "backend/var/pipeline-tests/given-pages-request.json";

/** Ordered by a digest of the seed and each address, so the same seed and list draw the same pages anywhere. */
export function drawDigestTrialPages(policy: DigestTrialPolicy, seed: string) {
  const rank = (url: string) => createHash("sha256").update(`${seed}\n${url}`).digest("hex");
  return policy.candidates
    .map(candidate => ({ candidate, rank: rank(candidate.url) }))
    .sort((left, right) => (left.rank < right.rank ? -1 : left.rank > right.rank ? 1 : 0))
    .slice(0, policy.articles_a_dispatch)
    .map(({ candidate }) => ({ feed_id: candidate.source_id, url: candidate.url, title: candidate.title }));
}

if (import.meta.main) {
  const root = process.cwd();
  const env = z.object({ GITHUB_RUN_ID: z.string().regex(/^[1-9]\d*$/u), GITHUB_SHA: CommitShaSchema }).parse(process.env);
  const policy = await readDigestTrialPolicy(root);
  const request = GivenPagesRequestSchema.parse({
    execution: Number(env.GITHUB_RUN_ID), commit: env.GITHUB_SHA,
    shard_count: countDigestTrialShards(policy), pages: drawDigestTrialPages(policy, env.GITHUB_RUN_ID),
  });
  await Bun.write(join(root, ...GIVEN_PAGES_REQUEST_FILE.split("/")), JSON.stringify(request, null, 2));
  // The workflow appends stdout to the step's outputs, so only `key=value` lines go here.
  process.stdout.write(`seed=${env.GITHUB_RUN_ID}\n`);
  process.stdout.write(`addresses=${request.pages.map(page => page.url).join(" ")}\n`);
  process.stdout.write(`feeds=${request.pages.map(page => page.feed_id).join(" ")}\n`);
}
