/** Temporary live check of persist-state against a throwaway release; removed before review. */
import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { join } from "node:path";

const repository = process.env.GITHUB_REPOSITORY!;
const token = process.env.GITHUB_TOKEN!;
const root = process.cwd();
const config = await Bun.file("config/persist-state.json").json() as { release_tag: string };
const tag = config.release_tag;
assert(tag.startsWith("topic-state-smoke-"), "the live check runs only against a throwaway tag");

type Asset = { id: number; name: string; size: number; state: string; digest: string | null };
type Manifest = { snapshot_id: string; base_snapshot_id: string | null; input_coverage: string; assets: { name: string; kind: string }[] };

async function github(url: string, init: RequestInit = {}) {
  const response = await fetch(url.startsWith("https://") ? url : `https://api.github.com/repos/${repository}/${url}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", ...(init.headers ?? {}) },
  });
  assert(response.ok, `${url} answered ${response.status}`);
  return await response.json() as any;
}
const releaseInfo = () => github(`releases/tags/${tag}`);
const listAssets = async () => github(`releases/${(await releaseInfo()).id}/assets?per_page=100`) as Promise<Asset[]>;
const names = async () => (await listAssets()).map(asset => asset.name).sort();
const kept = (...manifests: Manifest[]) => [...new Set(manifests.flatMap(
  manifest => [`manifest-${manifest.snapshot_id}.json`, ...manifest.assets.map(asset => asset.name)]))].sort();

const child = Bun.spawn([process.execPath, "services/persist-state/src/serve-state-api.ts"], {
  cwd: root, stdin: "pipe", stdout: "pipe", stderr: "inherit", env: process.env,
});
const reader = child.stdout.getReader();
let line = "";
while (!line.includes("\n")) {
  const { value, done } = await reader.read();
  assert(!done, "the listener stopped before it was ready");
  line += new TextDecoder().decode(value);
}
const { port } = JSON.parse(line) as { port: number };
console.log(`listener ready on ${port}`);

async function post(operation: string, body: Record<string, unknown>) {
  const response = await fetch(`http://127.0.0.1:${port}/api/2026-12-27/${operation}`, {
    method: "POST", headers: { "content-type": "application/json" }, timeout: false,
    body: JSON.stringify({ version: "2026-12-27", ...body }),
  } as RequestInit & { timeout: false });
  return { status: response.status, body: await response.json() as any };
}
async function load(body: Record<string, unknown> = {}) {
  const reply = await post("load-state-snapshot", body);
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as { directory: string; manifest: Manifest | null; head: string | null; used_previous: boolean; downloaded_bytes: number };
}
async function publish(directory: string, head: string | null) {
  const reply = await post("publish-state-snapshot", { directory, head });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body.manifest as Manifest;
}

const contents = new Map<string, Uint8Array>();
async function change(directory: string, files: Record<string, number>) {
  const draftPath = join(root, directory, "snapshot-draft.json");
  const draft = await Bun.file(draftPath).json() as any;
  for (const [name, size] of Object.entries(files)) {
    const bytes = new Uint8Array(randomBytes(size));
    contents.set(name, bytes);
    await Bun.write(join(root, directory, name), bytes);
    if (!draft.files.includes(name)) draft.files.push(name);
    draft.carried_files = draft.carried_files.filter((file: string) => file !== name);
  }
  draft.integrity = "valid";
  draft.encoder ??= { preset: "smoke", event_prefix: "event: ", topic_prefix: "topic: ", dimensions: 768, precision: "float32" };
  await Bun.write(draftPath, JSON.stringify(draft));
}
const same = async (directory: string, name: string) =>
  assert.deepEqual(new Uint8Array(await Bun.file(join(root, directory, name)).arrayBuffer()), contents.get(name), name);

// 1. An empty start, then a first publish that creates the release and its tag.
const missing = await post("load-state-snapshot", {});
assert.equal(missing.body.code, "STATE_MISSING");
const first = await load({ allow_empty_start: true });
await change(first.directory, {
  "graph.sqlite": 3_000_000, "stories-2026-W52.tar": 40_000_000, "events.tar": 1_000_000, "cold-2026-11.tar": 200_000,
});
const m1 = await publish(first.directory, null);
assert.deepEqual(await names(), kept(m1));
const release = await releaseInfo();
assert.equal(release.prerelease, true);
const ref = await github(`git/ref/tags/${tag}`);
assert.equal((await github(`git/commits/${ref.object.sha}`)).parents.length, 0, "the tag commit has no parents");
console.log("first publish", m1.snapshot_id);

// 2. Load returns identical bytes; a cold month downloads only when asked.
const loaded = await load();
assert.equal(loaded.head, m1.snapshot_id);
assert.equal(loaded.used_previous, false);
for (const name of ["graph.sqlite", "stories-2026-W52.tar", "events.tar"]) await same(loaded.directory, name);
assert.equal(await Bun.file(join(root, loaded.directory, "cold-2026-11.tar")).exists(), false);
await load({ directory: loaded.directory, cold_months: ["2026-11"] });
await same(loaded.directory, "cold-2026-11.tar");
console.log("load ok, downloaded", loaded.downloaded_bytes);

// 3. A changed file is uploaded; unchanged assets keep their ids.
const before = new Map((await listAssets()).map(asset => [asset.name, asset.id]));
await change(loaded.directory, { "events.tar": 1_000_000 });
const m2 = await publish(loaded.directory, loaded.head);
const after = await listAssets();
for (const asset of after) if (asset.name.startsWith("graph-")) assert.equal(asset.id, before.get(asset.name));
assert.deepEqual(after.map(asset => asset.name).sort(), kept(m1, m2));
assert.ok(after.every(asset => asset.state === "uploaded"));
console.log("second publish", m2.snapshot_id, "digests", after.filter(asset => asset.digest).length, "of", after.length);

// 4. A publish over a moved head is refused; the oldest snapshot's own assets go.
const left = await load();
const right = await load();
await change(left.directory, { "events.tar": 900_000 });
const m3 = await publish(left.directory, left.head);
await change(right.directory, { "events.tar": 800_000 });
const moved = await post("publish-state-snapshot", { directory: right.directory, head: right.head });
assert.equal(moved.body.code, "STATE_HEAD_MOVED");
assert.deepEqual(await names(), kept(m2, m3));
console.log("moved head refused", m3.snapshot_id);

// 5. A corrupt head loads the previous snapshot, and the next publish succeeds and removes it.
const future = new Date(Date.now() + 3_600_000).toISOString().replace(/[-:.]/g, "");
const bogus = `manifest-${future}-000000000000.json`;
const upload = (release.upload_url as string).replace(/\{.*$/, "");
await github(`${upload}?name=${bogus}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
const fallback = await load();
assert.equal(fallback.used_previous, true);
assert.equal(fallback.manifest?.snapshot_id, m3.snapshot_id);
await change(fallback.directory, { "events.tar": 700_000 });
const m4 = await publish(fallback.directory, fallback.head);
assert.equal(m4.base_snapshot_id, m3.snapshot_id);
assert.equal(m4.input_coverage, "partial");
assert.deepEqual(await names(), kept(m3, m4));
const final = await load();
assert.equal(final.head, m4.snapshot_id);
await same(final.directory, "events.tar");
console.log("corrupt head recovered", m4.snapshot_id);

child.stdin.end();
assert.equal(await child.exited, 0);
console.log("live check passed");
