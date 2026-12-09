/** Compare Council artifacts rendered from the same Python and Bun draw inputs. */
import { Buffer } from "node:buffer";
import { DigestItemIdSchema, UrlSchema } from "@idhazh/common-contracts";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { ClusterDrawResult } from "../src/declare-cluster-draw";
import { DrawAttemptSchema } from "../src/declare-similarity-preparation";
import { renderClusterDraw } from "../src/render-cluster-draw";

const Comparison = z.strictObject({
  window: z.array(z.strictObject({ article: z.strictObject({ item_id: DigestItemIdSchema, source_url: UrlSchema }) })),
  reference: ClusterDrawResult, candidate: ClusterDrawResult, cosine_weight: z.number(),
  versions: z.record(z.string(), z.iso.date()),
});
try {
  const { window, reference, candidate, cosine_weight, versions } = Comparison.parse(JSON.parse(await Bun.stdin.text()));
  const key = DrawAttemptSchema.parse({
    date: reference.sampling.date, run_id: reference.sampling.run_id, attempt: reference.sampling.attempt,
  });
  const cell = { ...key, judge_id: "content-similarity-judge", git_sha: "0".repeat(40), shard: 0, shards: 3 };
  const render = (result: ClusterDrawResult) => renderClusterDraw({
    request: { articles: window }, key, cell, result, trial: false, cosineWeight: cosine_weight,
    versions: JSON.stringify(versions), feedback: undefined,
  });
  const before = render(reference), after = render(candidate);
  if (!before.ready || !after.ready || before.files.length !== after.files.length
    || before.files.some((file, index) => {
      const other = after.files[index]!;
      return file.path !== other.path || !Buffer.from(file.bytes).equals(Buffer.from(other.bytes))
        || measureBytes(Buffer.from(file.bytes)).sha256 !== measureBytes(Buffer.from(other.bytes)).sha256;
    })) {
    throw new Error("Council artifacts differ");
  }
} catch {
  console.error("Council draw artifact parity failed");
  process.exitCode = 1;
}
