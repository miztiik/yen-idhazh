/** Project the completed selection, and expose body text only for the requested shard. */
import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import {
  CommitShaSchema, CountSchema, DateStampSchema, PositiveCountSchema, RunIdSchema,
  Sha256Schema, deriveDigestItemId, deriveUrlKey,
} from "../../../packages/common-contracts/src/schemas/primitives";
import { DigestSelectedArticlesArtifactSchema } from "../../../packages/common-contracts/src/schemas/selected-article.schema";

function seconds(instant: string): string {
  return `${instant.slice(0, 19)}Z`;
}

export async function exportDigestInput(raw: unknown) {
  if (raw === null || typeof raw !== "object") throw new Error("Missing selected input request");
  const value = Object.fromEntries(Object.entries(raw));
  const run_id = RunIdSchema.parse(value.run_id);
  const date = DateStampSchema.parse(value.date);
  const attempt = PositiveCountSchema.parse(value.attempt);
  const producer_sha = CommitShaSchema.parse(value.producer_sha);
  const artifact_sha256 = Sha256Schema.parse(value.artifact_sha256);
  const limit = PositiveCountSchema.parse(value.max_items);
  const maxBody = PositiveCountSchema.parse(value.max_body_bytes);
  if (typeof value.member !== "string" || !run_id.startsWith(`${date}-`)) {
    throw new Error("Selection request does not match its UTC run");
  }
  const member = resolve(value.member);
  const info = await lstat(member);
  // The source body and its feed fields are bounded. JSON may escape each byte sixfold.
  const maxBytes = 6 * maxBody * (1 + 2 * limit);
  if (basename(member) !== "selected-articles.json" || !info.isFile() || info.size > maxBytes) {
    throw new Error("Selection must be its bounded regular member");
  }
  const bytes = await readFile(member);
  if (bytes.length > maxBytes || createHash("sha256").update(bytes).digest("hex") !== artifact_sha256) {
    throw new Error("Selection member checksum does not match");
  }
  const artifact = DigestSelectedArticlesArtifactSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (artifact.run_id !== run_id || artifact.date !== date || artifact.attempt !== attempt
    || artifact.producer_sha !== producer_sha || artifact.articles.length > limit) {
    throw new Error("Selection differs from its producing execution or work bound");
  }
  const plan = {
    date, run_id, generated_at: seconds(artifact.evaluated_at),
    selected_input: {
      producer_sha, attempt, artifact_sha256, config_sha256: artifact.config_sha256,
      rank_version: `selected-articles-${artifact.schema_version}`,
    },
    items: artifact.articles.map(item => {
      const canonical = new URL(item.canonical_url);
      if (canonical.href !== item.canonical_url || canonical.username || canonical.password
        || deriveUrlKey(canonical.href) !== item.url_key
        || Buffer.byteLength(item.article_text, "utf8") > maxBody) {
        throw new Error("Selected article differs from its canonical address or body bound");
      }
      return {
        item_id: deriveDigestItemId(item.url_key), url_key: item.url_key, canonical_url: item.canonical_url,
        source_id: item.feed_id, title: item.title,
        published_at: item.timing_at === null ? null : seconds(item.timing_at),
        time_source: item.timing_basis === "unavailable" ? "unknown"
          : item.timing_basis === "published_at" ? "feed" : "first_seen",
        rank_score: item.ratings.base_article_score + artifact.rank_offset,
      };
    }),
  };
  if (value.operation === "plan") return { plan };
  if (value.operation !== "work") throw new Error("Unknown selected input operation");
  const shard = CountSchema.parse(value.shard);
  const shards = PositiveCountSchema.parse(value.shards);
  if (shard >= shards) throw new Error("Worker does not own a selected shard");
  return {
    plan,
    articles: artifact.articles.flatMap((item, index) => index % shards === shard ? [{
      item_id: plan.items[index]!.item_id, url_key: item.url_key,
      fetched_at: seconds(item.fetched_at), extractor_version: item.extractor_version,
      sanitizer_version: item.sanitizer_version, article_text: item.article_text,
    }] : []),
  };
}

if (import.meta.main) {
  try {
    const reply = await exportDigestInput(await Bun.stdin.json());
    process.stdout.write(JSON.stringify(reply));
  } catch {
    // Validation errors can contain article text; keep it off job logs.
    console.error("Selected digest input verification refused");
    process.exitCode = 1;
  }
}
