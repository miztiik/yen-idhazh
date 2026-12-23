/** Admit only explicitly named Articles from one bounded native Digest recovery attempt. */
import { lstat, mkdir, open, readFile, realpath, rmdir, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { DigestItemIdSchema, DigestSelectedArticlesArtifactSchema, readDigestSelection, RelPathSchema } from "@idhazh/common-contracts";
import { DIGEST_SELECTION_FILE } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { readDigestActionsArtifacts } from "../../digest-publisher/src/read-digest-actions-artifacts";
import { readRetainedArchive } from "../../digest-publisher/src/read-retained-archive";
import { admitRetainedInventory, restoreDigestInputs } from "../../digest-publisher/src/restore-digest-inputs";
import { ARTICLE_MEMBER_SUFFIX } from "./digest-item-members";

type Selection = ReturnType<typeof readDigestSelection>;
type Limits = Parameters<typeof readDigestActionsArtifacts>[0]["limits"] &
  Pick<Parameters<typeof restoreDigestInputs>[0], "maxExpandedBytes" | "maxFileBytes" | "maxMembers">;

export const DIGEST_REPLAY_ROOT = "backend/var/retained-article-verification";
export const DIGEST_REPLAY_SELECTION = `source/${DIGEST_SELECTION_FILE}`;
export const DigestReplayRun = z.string().regex(/^[1-9]\d*$/u).refine(run => Number.isSafeInteger(Number(run)));

const Attempt = z.object({
  id: z.int().positive(),
  run_attempt: z.int().positive(),
  head_sha: z.string().regex(/^[a-f0-9]{40}$/u),
});

export function readDigestReplayIds(value: unknown, limit: number) {
  const raw = z.string().parse(value);
  const ids = z.array(DigestItemIdSchema).min(1).max(limit).parse(raw.split(",", limit + 1).map(id => id.trim()));
  if (new Set(ids).size !== ids.length) throw new Error("Retained Digest item IDs must be unique");
  return ids;
}

export function readReplaySelection(bytes: Uint8Array, dispatchCount?: number): Selection {
  const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const count = dispatchCount ?? DigestSelectedArticlesArtifactSchema.parse(raw).articles
    .reduce((max, item) => Math.max(max, (item.worker_assignment ?? -1) + 1), 1);
  return readDigestSelection(raw, count);
}

export function readReplayArticles(selection: Selection, itemIds: readonly string[], files: ReadonlyMap<string, Uint8Array>) {
  const selected = new Map(selection.articles.map(item => [item.item_id, item]));
  return itemIds.map(id => {
    const planned = selected.get(id);
    const data = files.get(id);
    if (planned === undefined || data === undefined) throw new Error("Selected item has no retained planned Article");
    const article = ArticleSchema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)));
    if (!article.success || article.data.status !== "ok" || article.data.text === null
      || article.data.item_id !== id || article.data.url_key !== planned.url_key
      || article.data.source_id !== planned.feed_id || article.data.tier !== planned.tier
      || article.data.canonical_url !== planned.canonical_url) {
      throw new Error("Retained Article is ineligible or differs from its planned identity");
    }
    return { selected: planned, article: article.data, bytes: data };
  });
}

export async function readBoundedReplayFile(root: string, name: string, maxBytes: number, signal: AbortSignal) {
  const path = await regularLedgerPath(root, name, "file", () => new Error("Retained Digest input is not a plain file"));
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error("Retained Digest input exceeds its byte limit");
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new Error("Retained Digest input changed while reading");
    return bytes.subarray(0, offset);
  } finally { await file.close(); }
}

export async function createDigestReplayDirectory(repository: string, name: string) {
  RelPathSchema.parse(name);
  const target = resolve(repository, ...name.split("/"));
  // The trusted checkout is fixed; no named child of it may be a symlink or junction.
  let directory = await realpath(repository);
  const parts = name.split("/");
  for (const [index, part] of parts.entries()) {
    directory = join(directory, part);
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) {
      if (index === parts.length - 1 || !(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    if (!(await lstat(directory)).isDirectory() || await realpath(directory) !== directory) {
      throw new Error("Retained Digest directory crosses a symlink or junction");
    }
  }
  if (directory !== target) throw new Error("Retained Digest directory left the checkout");
  return directory;
}

export async function stageRetainedDigestInputs(input: {
  repository: string;
  hostname: string;
  sourceRepository: string;
  sourceRunId: string;
  itemIds: readonly string[];
  limits: Limits;
  signal: AbortSignal;
}) {
  const { limits, signal } = input;
  const actions = readDigestActionsArtifacts({
    hostname: input.hostname, repository: input.sourceRepository, sourceRunId: input.sourceRunId, limits, signal,
  });
  const latest = await actions.json(actions.runEndpoint);
  const initial = Attempt.parse(latest);
  const attempt = `${actions.runEndpoint}/attempts/${initial.run_attempt}`;
  const exact = await actions.json(attempt);
  const { id, run_attempt, head_sha } = Attempt.parse(exact);
  if (id !== initial.id || run_attempt !== initial.run_attempt || head_sha !== initial.head_sha) {
    throw new Error("The retained Digest source attempt changed during admission");
  }
  const inventory = admitRetainedInventory(input.sourceRunId, exact,
    await actions.list(`${attempt}/jobs`, "jobs"), await actions.list(`${actions.runEndpoint}/artifacts`, "artifacts"));
  const archive = await actions.readZip(inventory.selection);
  const retained = await readRetainedArchive(archive, limits, new Set([DIGEST_SELECTION_FILE]), signal);
  const selectionBytes = retained.files.get(DIGEST_SELECTION_FILE);
  if (selectionBytes === undefined) throw new Error("The retained Digest has no planner selection");
  const archives = new Map([["selection", archive]]);
  for (const [shard, worker] of inventory.workers) archives.set(`items-${shard}`, await actions.readZip(worker));
  const finalRun = await actions.json(actions.runEndpoint);
  const final = Attempt.extend({ status: z.literal("completed"), path: z.literal(".github/workflows/digest.yml"),
    conclusion: z.enum(["success", "failure"]) }).parse(finalRun);
  if (final.id !== id || final.run_attempt !== run_attempt || final.head_sha !== head_sha) {
    throw new Error("The retained Digest source attempt changed while downloading");
  }
  const root = await createDigestReplayDirectory(input.repository, DIGEST_REPLAY_ROOT);
  const scratch = join(root, "recovery");
  const recovered = await restoreDigestInputs({ ...limits, inventory, archives, destination: scratch, signal });
  try {
    const files = new Map<string, Uint8Array>();
    for (const id of input.itemIds) {
      const member = `${id}${ARTICLE_MEMBER_SUFFIX}`;
      if (recovered.members.includes(member)) files.set(id, await readFile(join(scratch, member), { signal }));
    }
    const articles = readReplayArticles(recovered.selection, input.itemIds, files);
    await mkdir(dirname(join(root, DIGEST_REPLAY_SELECTION)), { mode: 0o700 });
    await mkdir(join(root, "inputs"), { mode: 0o700 });
    await Bun.write(join(root, DIGEST_REPLAY_SELECTION), selectionBytes);
    for (const { article, bytes } of articles) {
      await Bun.write(join(root, "inputs", `${article.item_id}${ARTICLE_MEMBER_SUFFIX}`), bytes);
    }
    return { source: recovered.source, date: recovered.selection.date };
  } finally {
    for (const name of recovered.members) await unlink(join(scratch, name));
    await rmdir(scratch);
  }
}
