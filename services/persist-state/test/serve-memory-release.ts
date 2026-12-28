/** How does an in-memory GitHub release answer the calls persist-state makes, at the fetch boundary? */

type StoredAsset = {
  id: number; name: string; bytes: Uint8Array<ArrayBuffer>; digest: string; state: "uploaded" | "open";
};

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

export function createMemoryRelease(repository = "owner/repo", pageSize = 100) {
  const api = `https://api.github.com/repos/${repository}`;
  const uploads = `https://uploads.github.com/repos/${repository}`;
  const assets = new Map<number, StoredAsset>();
  const commits = new Map<string, readonly string[]>();
  const tags = new Map<string, string>();
  let release: { id: number; tag: string } | null = null;
  let next = 100;
  let interrupted: (name: string) => boolean = () => false;
  const uploaded: string[] = [];

  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    Response.json(body, { status, headers });
  const listed = ({ id, name, bytes, digest, state }: StoredAsset) =>
    ({ id, name, size: bytes.byteLength, digest, state });
  const byName = (name: string) => [...assets.values()].find(asset => asset.name === name);

  async function fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const method = init.method ?? "GET";
    const target = new URL(url);
    const address = `${target.origin}${target.pathname}`;
    const body = () => JSON.parse(String(init.body)) as Record<string, unknown>;

    if (method === "GET" && address.startsWith(`${api}/releases/tags/`)) {
      const tag = address.slice(`${api}/releases/tags/`.length);
      return release?.tag === tag ? json({ id: release.id }) : json({ message: "Not Found" }, 404);
    }
    if (method === "POST" && address === `${api}/git/trees`) return json({ sha: `tree-${next++}` }, 201);
    if (method === "POST" && address === `${api}/git/commits`) {
      const commit = `commit-${next++}`;
      commits.set(commit, body().parents as string[]);
      return json({ sha: commit }, 201);
    }
    if (method === "POST" && address === `${api}/git/refs`) {
      const ref = String(body().ref);
      if (tags.has(ref)) return json({ message: "Reference already exists" }, 422);
      tags.set(ref, String(body().sha));
      return json({ ref }, 201);
    }
    if (method === "POST" && address === `${api}/releases`) {
      release = { id: next++, tag: String(body().tag_name) };
      return json({ id: release.id }, 201);
    }
    if (release !== null && method === "GET" && address === `${api}/releases/${release.id}/assets`) {
      const page = Number(target.searchParams.get("page") ?? 1);
      const all = [...assets.values()];
      const headers: Record<string, string> = page * pageSize < all.length
        ? { link: `<${address}?per_page=100&page=${page + 1}>; rel="next"` } : {};
      return json(all.slice((page - 1) * pageSize, page * pageSize).map(listed), 200, headers);
    }
    if (release !== null && method === "POST" && address === `${uploads}/releases/${release.id}/assets`) {
      const name = target.searchParams.get("name")!;
      if (byName(name) !== undefined) return json({ message: "Validation Failed: already_exists" }, 422);
      const bytes = new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
      const id = next++;
      if (interrupted(name)) {
        // GitHub can leave an empty, unfinished asset behind a failed upload.
        assets.set(id, { id, name, bytes: new Uint8Array(), digest: "", state: "open" });
        return json({ message: "Bad Gateway" }, 502);
      }
      const asset: StoredAsset = { id, name, bytes, digest: `sha256:${sha256(bytes)}`, state: "uploaded" };
      assets.set(id, asset);
      uploaded.push(name);
      return json(listed(asset), 201);
    }
    const single = address.startsWith(`${api}/releases/assets/`)
      ? assets.get(Number(address.slice(`${api}/releases/assets/`.length))) : undefined;
    if (method === "GET" && single !== undefined) {
      return new Response(single.bytes, { headers: { "content-type": "application/octet-stream" } });
    }
    if (method === "DELETE" && single !== undefined) {
      assets.delete(single.id);
      return new Response(null, { status: 204 });
    }
    return json({ message: "Not Found" }, 404);
  }

  return {
    fetch,
    uploaded,
    names: () => [...assets.values()].map(asset => asset.name).sort(),
    tagParents: (tag: string) => commits.get(tags.get(`refs/tags/${tag}`)!),
    hasRelease: () => release !== null,
    interruptUploads(match: (name: string) => boolean) {
      interrupted = match;
    },
    /** Rewrites a stored JSON asset and its listed digest, as an earlier writer would have published it. */
    rewriteJson(name: string, edit: (value: Record<string, unknown>) => unknown) {
      const asset = byName(name)!;
      const value = JSON.parse(new TextDecoder().decode(asset.bytes)) as Record<string, unknown>;
      asset.bytes = new TextEncoder().encode(`${JSON.stringify(edit(value))}\n`);
      asset.digest = `sha256:${sha256(asset.bytes)}`;
    },
    /** Changes one stored byte while the listing keeps the old size and digest. */
    corrupt(name: string) {
      const asset = byName(name)!;
      const bytes = asset.bytes.slice();
      bytes[0] = bytes[0]! ^ 0xff;
      asset.bytes = bytes;
    },
  };
}
