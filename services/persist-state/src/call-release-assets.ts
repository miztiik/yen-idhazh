/** How does one release and its assets get read and written through the GitHub API? */
import { Octokit } from "@octokit/rest";
import { z } from "zod";

const ReleaseAssetReplySchema = z.object({
  id: z.int().positive(),
  name: z.string(),
  size: z.int().nonnegative(),
  // "uploaded", or "open"/"starter" for an upload that never finished.
  state: z.string(),
  // GitHub's own "sha256:<hex>" of the stored bytes, absent on some assets.
  digest: z.string().nullish(),
});
export type ReleaseAsset = z.infer<typeof ReleaseAssetReplySchema>;
const ReleaseReplySchema = z.object({ id: z.int().positive() });

export type ReleaseStore = Readonly<{
  findRelease(signal: AbortSignal): Promise<number | null>;
  createRelease(signal: AbortSignal): Promise<number>;
  listAssets(releaseId: number, signal: AbortSignal): Promise<ReleaseAsset[]>;
  openAsset(assetId: number, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;
  uploadAsset(releaseId: number, name: string, body: Blob, signal: AbortSignal): Promise<ReleaseAsset>;
  deleteAsset(assetId: number, signal: AbortSignal): Promise<void>;
}>;

const NOTE = "State snapshots kept by services/persist-state, which adds and deletes these assets. Do not edit them by hand.";

function readStatus(error: unknown): number | null {
  return error instanceof Error && "status" in error ? Number(error.status) : null;
}

export function createReleaseStore(input: {
  token: string;
  repository: string;
  tag: string;
  committer: Readonly<{ name: string; email: string }>;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}): ReleaseStore {
  const [owner, repo] = input.repository.split("/") as [string, string];
  const at = { owner, repo };
  const quiet = () => {};
  const octokit = new Octokit({
    auth: input.token,
    userAgent: "yen-idhazh-persist-state",
    // The service reports its own failures; Octokit's console lines are not structured records.
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet },
    ...(input.fetch === undefined ? {} : { request: { fetch: input.fetch } }),
  });

  // The tag points at a commit with no parents, so a squash of main's history can still drop old objects.
  async function tagAnEmptyCommit(signal: AbortSignal): Promise<void> {
    const tree = await octokit.rest.git.createTree({
      ...at, tree: [{ path: "README.md", mode: "100644", type: "blob", content: `${NOTE}\n` }], request: { signal },
    });
    const commit = await octokit.rest.git.createCommit({
      ...at, message: `Anchor the ${input.tag} release`, tree: tree.data.sha, parents: [],
      author: input.committer, committer: input.committer, request: { signal },
    });
    try {
      await octokit.rest.git.createRef({ ...at, ref: `refs/tags/${input.tag}`, sha: commit.data.sha, request: { signal } });
    } catch (error) {
      // 422 means the tag exists, and the release then uses it.
      if (readStatus(error) !== 422) throw error;
    }
  }

  return {
    async findRelease(signal) {
      try {
        const reply = await octokit.rest.repos.getReleaseByTag({ ...at, tag: input.tag, request: { signal } });
        return ReleaseReplySchema.parse(reply.data).id;
      } catch (error) {
        if (readStatus(error) === 404) return null;
        throw error;
      }
    },
    async createRelease(signal) {
      await tagAnEmptyCommit(signal);
      const reply = await octokit.rest.repos.createRelease({
        ...at, tag_name: input.tag, name: input.tag, body: NOTE, prerelease: true, make_latest: "false",
        request: { signal },
      });
      return ReleaseReplySchema.parse(reply.data).id;
    },
    async listAssets(releaseId, signal) {
      const assets = await octokit.paginate(octokit.rest.repos.listReleaseAssets, {
        ...at, release_id: releaseId, per_page: 100, request: { signal },
      });
      return z.array(ReleaseAssetReplySchema).parse(assets);
    },
    async openAsset(assetId, signal) {
      const reply = await octokit.rest.repos.getReleaseAsset({
        ...at, asset_id: assetId, headers: { accept: "application/octet-stream" },
        request: { signal, parseSuccessResponseBody: false },
      });
      // With parsing off, Octokit hands back the response body stream.
      return reply.data as unknown as ReadableStream<Uint8Array>;
    },
    async uploadAsset(releaseId, name, body, signal) {
      const reply = await octokit.rest.repos.uploadReleaseAsset({
        ...at, release_id: releaseId, name,
        // Octokit sends `data` as the raw request body; its type names only a string.
        data: body as unknown as string,
        headers: { "content-type": "application/octet-stream", "content-length": body.size },
        request: { signal },
      });
      return ReleaseAssetReplySchema.parse(reply.data);
    },
    async deleteAsset(assetId, signal) {
      try {
        await octokit.rest.repos.deleteReleaseAsset({ ...at, asset_id: assetId, request: { signal } });
      } catch (error) {
        if (readStatus(error) !== 404) throw error;
      }
    },
  };
}
