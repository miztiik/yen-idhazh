import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createReleaseStore } from "../src/call-release-assets";
import { createStateApp } from "../src/create-state-app";
import type { StateEvent } from "../src/create-state-event";
import {
  GET_STATE_HEALTH_PATH, GET_STATE_SCHEMA_PATH, LOAD_STATE_SNAPSHOT_PATH, PUBLISH_STATE_SNAPSHOT_PATH,
} from "../src/declare-api-paths";
import {
  LoadStateSnapshotResultSchema, PublishStateSnapshotResultSchema, retireLegacyConsumedFacts,
  SnapshotDraftSchema, STATE_CONTRACT_VERSION,
  type SnapshotDraft, type SnapshotManifest,
} from "../src/declare-state-contracts";
import { loadStateConfig, type StateConfig } from "../src/load-state-config";
import { nameManifestAsset } from "../src/name-state-assets";
import { StateReadySchema } from "../src/read-state-startup";
import { createMemoryRelease } from "./serve-memory-release";

const repository = resolve(import.meta.dir, "../../..");
// Scratch stays in the checkout's ignored run folder.
const scratch = join(repository, "backend/var/persist-state-test");
const version = STATE_CONTRACT_VERSION;
const ENCODER = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 768, precision: "float32",
} as const;

let config: StateConfig;
let root: string;
beforeAll(async () => {
  config = await loadStateConfig(repository);
});
beforeEach(async () => {
  root = join(scratch, randomUUID());
  await mkdir(root, { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// A two-asset page makes every listing walk GitHub's pagination.
function serve(release = createMemoryRelease("owner/repo", 2), settings: Partial<StateConfig> = {}) {
  const events: StateEvent[] = [];
  const app = createStateApp({
    config: { ...config, ...settings }, root,
    store: createReleaseStore({
      token: "test-token", repository: "owner/repo", tag: config.release_tag,
      committer: { name: "tester", email: "tester@example.invalid" }, fetch: release.fetch,
    }),
    writeEvent: event => {
      events.push(event);
    },
  });
  const send = (path: string, init?: RequestInit) => app.fetch(new Request(`http://127.0.0.1${path}`, init));
  const post = async (path: string, body: unknown) => {
    const response = await send(path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const load = async (request: Record<string, unknown> = {}) => {
    const reply = await post(LOAD_STATE_SNAPSHOT_PATH, { version, ...request });
    expect(reply).toMatchObject({ status: 200 });
    return LoadStateSnapshotResultSchema.parse(reply.body);
  };
  const publish = (directory: string, head: string | null) =>
    post(PUBLISH_STATE_SNAPSHOT_PATH, { version, directory, head });
  const published = async (directory: string, head: string | null): Promise<SnapshotManifest> => {
    const reply = await publish(directory, head);
    expect(reply).toMatchObject({ status: 200 });
    return PublishStateSnapshotResultSchema.parse(reply.body).manifest;
  };
  return { release, events, send, post, load, publish, published };
}
type Service = ReturnType<typeof serve>;

const draftFile = (directory: string) => join(root, directory, "snapshot-draft.json");
const readDraft = async (directory: string) => SnapshotDraftSchema.parse(await Bun.file(draftFile(directory)).json());
const readText = (directory: string, name: string) => Bun.file(join(root, directory, name)).text();
const exists = (directory: string, name: string) => Bun.file(join(root, directory, name)).exists();

/** Writes or drops files in a loaded directory, and marks its draft ready to publish. */
async function change(directory: string, files: Record<string, string | Uint8Array | null>, draft: Partial<SnapshotDraft> = {}) {
  const current = await readDraft(directory);
  const listed = new Set(current.files);
  const carried = new Set(current.carried_files);
  for (const [name, content] of Object.entries(files)) {
    carried.delete(name);
    if (content === null) {
      listed.delete(name);
      continue;
    }
    await Bun.write(join(root, directory, name), content);
    listed.add(name);
  }
  await Bun.write(draftFile(directory), JSON.stringify({
    ...current, encoder: current.encoder ?? ENCODER, integrity: "valid",
    files: [...listed], carried_files: [...carried], ...draft,
  }));
}

async function publishChange(service: Service, files: Record<string, string | Uint8Array | null>) {
  const loaded = await service.load({ allow_empty_start: true });
  await change(loaded.directory, files);
  return service.published(loaded.directory, loaded.head);
}

const assetName = (manifest: SnapshotManifest, kind: string) => manifest.assets.find(asset => asset.kind === kind)!.name;
const releaseNames = (...manifests: SnapshotManifest[]) => [...new Set(manifests.flatMap(
  manifest => [nameManifestAsset(manifest.snapshot_id), ...manifest.assets.map(asset => asset.name)]))].sort();

test("publish then load returns identical bytes under content-hash names", async () => {
  const service = serve();
  const files = {
    "graph.sqlite": crypto.getRandomValues(new Uint8Array(70_000)),
    "stories-2026-W52.tar": "stories of week 52",
    "events.tar": "events",
    "changes-2026-12.jsonl.gz": "changes",
  };
  const first = await service.load({ allow_empty_start: true });
  expect(first).toMatchObject({ manifest: null, head: null, used_previous: false });
  await change(first.directory, files);
  const manifest = await service.published(first.directory, null);

  const loaded = await service.load();
  expect(loaded).toMatchObject({ head: manifest.snapshot_id, used_previous: false });
  expect(loaded.manifest).toEqual(manifest);
  for (const [name, content] of Object.entries(files)) {
    const bytes = await Bun.file(join(root, loaded.directory, name)).bytes();
    expect(bytes).toEqual(typeof content === "string" ? new TextEncoder().encode(content) : content);
  }
  const events = manifest.assets.find(asset => asset.kind === "events")!;
  expect(events.name).toBe(`events-${new Bun.CryptoHasher("sha256").update("events").digest("hex")}.tar`);
  expect(service.release.names()).toEqual(releaseNames(manifest));
  // The release tag anchors on a commit with no history of its own.
  expect(service.release.tagParents(config.release_tag)).toEqual([]);
});

test("a publish stopped before its manifest leaves the previous snapshot current", async () => {
  const service = serve();
  const first = await publishChange(service, { "events.tar": "one" });
  const loaded = await service.load();
  await change(loaded.directory, { "events.tar": "two" });
  // A failed upload can leave an unfinished asset under the name; the next publish replaces it.
  service.release.interruptUploads(name => name.startsWith("events-"));
  expect(await service.publish(loaded.directory, loaded.head)).toMatchObject({
    status: 500, body: { code: "STATE_PUBLISH_FAILED" },
  });
  service.release.interruptUploads(name => name.startsWith("manifest-"));
  expect(await service.publish(loaded.directory, loaded.head)).toMatchObject({
    status: 500, body: { code: "STATE_PUBLISH_FAILED" },
  });

  const again = await service.load();
  expect(again).toMatchObject({ head: first.snapshot_id, used_previous: false });
  expect(await readText(again.directory, "events.tar")).toBe("one");
  service.release.interruptUploads(() => false);
  await change(again.directory, { "events.tar": "two" });
  const second = await service.published(again.directory, again.head);
  // The unfinished manifest from the stopped publish is cleaned up.
  expect(service.release.names()).toEqual(releaseNames(first, second));
});

test("a publish over a moved head is refused and changes nothing", async () => {
  const service = serve();
  await publishChange(service, { "events.tar": "one" });
  const left = await service.load();
  const right = await service.load();
  await change(left.directory, { "events.tar": "left" });
  await change(right.directory, { "events.tar": "right" });
  const winner = await service.published(left.directory, left.head);
  const before = service.release.names();

  expect(await service.publish(right.directory, right.head)).toMatchObject({
    status: 409, body: { code: "STATE_HEAD_MOVED" },
  });
  expect(service.release.names()).toEqual(before);
  expect((await service.load()).head).toBe(winner.snapshot_id);
});

test("a corrupt head loads the previous snapshot and the next publish succeeds", async () => {
  const service = serve();
  const first = await publishChange(service, { "events.tar": "one" });
  const second = await publishChange(service, { "events.tar": "two" });
  service.release.corrupt(nameManifestAsset(second.snapshot_id));

  const loaded = await service.load();
  expect(loaded).toMatchObject({ head: second.snapshot_id, used_previous: true });
  expect(loaded.manifest?.snapshot_id).toBe(first.snapshot_id);
  expect((await readDraft(loaded.directory)).input_coverage).toBe("partial");
  expect(service.events).toContainEqual(expect.objectContaining({
    type: "state_snapshot_passed_over", data: { snapshot_id: second.snapshot_id, reason: "MANIFEST_UNREADABLE" },
  }));

  await change(loaded.directory, {}, { input_coverage: "complete" });
  const third = await service.published(loaded.directory, loaded.head);
  expect(third).toMatchObject({ base_snapshot_id: first.snapshot_id, input_coverage: "partial" });
  expect((await service.load())).toMatchObject({ head: third.snapshot_id, used_previous: false });
  expect(service.release.names()).toEqual(releaseNames(first, third));
});

test("valid historical consumed-fact fields migrate; invalid values are refused", async () => {
  const service = serve();
  const manifest = await publishChange(service, { "events.tar": "one" });
  service.release.rewriteJson(
    nameManifestAsset(manifest.snapshot_id),
    value => ({ ...value, consumed_facts: [1, 2] }),
  );

  const loaded = await service.load();
  expect(loaded.manifest).toEqual(manifest);
  const validDraft = await Bun.file(draftFile(loaded.directory)).json() as Record<string, unknown>;
  expect(validDraft).not.toHaveProperty("consumed_facts");
  await Bun.write(
    draftFile(loaded.directory),
    JSON.stringify({ ...validDraft, consumed_facts: [1] }),
  );
  const extended = await service.load({ directory: loaded.directory });
  expect(extended.directory).toBe(loaded.directory);
  expect(
    await Bun.file(draftFile(loaded.directory)).json() as Record<string, unknown>,
  ).not.toHaveProperty("consumed_facts");

  const invalidDraft = { ...validDraft, consumed_facts: ["invalid"] };
  expect(
    SnapshotDraftSchema.safeParse(retireLegacyConsumedFacts(invalidDraft)).success,
  ).toBe(false);

  service.release.rewriteJson(
    nameManifestAsset(manifest.snapshot_id),
    value => ({ ...value, consumed_facts: [-1] }),
  );
  expect(await service.post(LOAD_STATE_SNAPSHOT_PATH, { version })).toMatchObject({
    status: 409, body: { code: "STATE_UNUSABLE" },
  });
});

test("an asset with the wrong sha256 loads the previous snapshot, and the next publish uploads it again", async () => {
  const service = serve();
  const first = await publishChange(service, { "events.tar": "one", "graph.sqlite": "graph" });
  const second = await publishChange(service, { "events.tar": "two" });
  service.release.corrupt(assetName(second, "events"));

  const loaded = await service.load();
  expect(loaded.manifest?.snapshot_id).toBe(first.snapshot_id);
  expect(await readText(loaded.directory, "events.tar")).toBe("one");
  expect(service.events).toContainEqual(expect.objectContaining({
    type: "state_snapshot_passed_over", data: { snapshot_id: second.snapshot_id, reason: "ASSET_CHANGED" },
  }));

  const uploadedBefore = service.release.uploaded.length;
  await change(loaded.directory, { "events.tar": "two" });
  const third = await service.published(loaded.directory, loaded.head);
  expect(service.release.uploaded.slice(uploadedBefore)).toEqual([
    assetName(third, "events"), nameManifestAsset(third.snapshot_id),
  ]);
  const after = await service.load();
  expect(after).toMatchObject({ head: third.snapshot_id, used_previous: false });
  expect(await readText(after.directory, "events.tar")).toBe("two");
});

test("unchanged assets are not uploaded again, and assets no kept manifest names are deleted", async () => {
  const service = serve();
  const first = await publishChange(service, { "events.tar": "one", "graph.sqlite": "graph" });
  const uploadedBefore = service.release.uploaded.length;
  const second = await publishChange(service, { "events.tar": "two" });
  expect(service.release.uploaded.slice(uploadedBefore)).toEqual([
    assetName(second, "events"), nameManifestAsset(second.snapshot_id),
  ]);
  expect(service.release.names()).toEqual(releaseNames(first, second));

  const third = await publishChange(service, { "events.tar": "three" });
  expect(service.release.names()).toEqual(releaseNames(second, third));
  expect(service.release.names()).not.toContain(assetName(first, "events"));
});

test("a load without a usable snapshot fails unless an empty start is asked for", async () => {
  const service = serve();
  expect(await service.post(LOAD_STATE_SNAPSHOT_PATH, { version })).toMatchObject({
    status: 409, body: { code: "STATE_MISSING" },
  });
  expect(service.release.hasRelease()).toBe(false);

  const only = await publishChange(service, { "events.tar": "one" });
  service.release.corrupt(nameManifestAsset(only.snapshot_id));
  expect(await service.post(LOAD_STATE_SNAPSHOT_PATH, { version })).toMatchObject({
    status: 409, body: { code: "STATE_UNUSABLE" },
  });
  const restart = await service.load({ allow_empty_start: true });
  expect(restart).toMatchObject({ manifest: null, head: only.snapshot_id });
  expect((await readDraft(restart.directory)).input_coverage).toBe("partial");
});

test("only a snapshot marked valid with every listed file publishes", async () => {
  const service = serve();
  const loaded = await service.load({ allow_empty_start: true });
  await change(loaded.directory, { "events.tar": "one" }, { integrity: "invalid" });
  expect(await service.publish(loaded.directory, null)).toMatchObject({
    status: 422, body: { code: "STATE_SNAPSHOT_INVALID" },
  });
  await change(loaded.directory, {}, { files: ["events.tar", "graph.sqlite"] });
  expect(await service.publish(loaded.directory, null)).toMatchObject({ status: 422 });
  expect(service.release.hasRelease()).toBe(false);
});

test("cold months download only when asked, stay carried otherwise and go when dropped", async () => {
  const service = serve();
  const first = await publishChange(service, {
    "events.tar": "one", "cold-2026-10.tar": "october", "cold-2026-11.tar": "november",
  });
  const loaded = await service.load();
  expect(await exists(loaded.directory, "cold-2026-10.tar")).toBe(false);
  expect((await readDraft(loaded.directory)).carried_files.sort()).toEqual(["cold-2026-10.tar", "cold-2026-11.tar"]);

  const more = await service.load({ directory: loaded.directory, cold_months: ["2026-10"] });
  expect(more).toMatchObject({ directory: loaded.directory, head: first.snapshot_id });
  expect(await readText(loaded.directory, "cold-2026-10.tar")).toBe("october");
  expect((await readDraft(loaded.directory)).carried_files).toEqual(["cold-2026-11.tar"]);

  const uploadedBefore = service.release.uploaded.length;
  await change(loaded.directory, { "cold-2026-11.tar": null });
  const second = await service.published(loaded.directory, loaded.head);
  expect(second.assets.map(asset => asset.kind).sort()).toEqual(["cold", "events"]);
  expect(service.release.uploaded.slice(uploadedBefore)).toEqual([nameManifestAsset(second.snapshot_id)]);

  const third = await publishChange(service, { "events.tar": "three" });
  expect(third.assets.map(asset => asset.kind).sort()).toEqual(["cold", "events"]);
  expect(service.release.names()).toEqual(releaseNames(second, third));
  const dropped = first.assets.find(asset => asset.name.startsWith("cold-2026-11-"))!;
  expect(service.release.names()).not.toContain(dropped.name);
});

test("a download over the warning size is reported", async () => {
  const service = serve(createMemoryRelease(), { warn_download_mb: 1 });
  await publishChange(service, { "events.tar": new Uint8Array(1_000_001).fill(7) });
  const loaded = await service.load();
  expect(loaded.downloaded_bytes).toBe(1_000_001);
  expect(service.events).toContainEqual(expect.objectContaining({
    type: "state_download_above_warning", data: { downloaded_bytes: 1_000_001, warn_bytes: 1_000_000 },
  }));
});

describe("routes", () => {
  test("health and schema answer without reaching GitHub", async () => {
    const service = serve();
    expect(await (await service.send(GET_STATE_HEALTH_PATH)).json()).toMatchObject({
      status: "ok", release_tag: "topic-state", snapshots_kept: 2,
    });
    expect((await service.send(GET_STATE_SCHEMA_PATH)).status).toBe(200);
    expect(service.release.hasRelease()).toBe(false);
  });

  test("bad requests are refused", async () => {
    const service = serve();
    expect(await service.post(LOAD_STATE_SNAPSHOT_PATH, { version, cold_months: ["October"] })).toMatchObject({
      status: 400, body: { code: "STATE_INVALID_REQUEST" },
    });
    for (const directory of ["backend/var/persist-state/elsewhere", "state/snapshot-000000000000"]) {
      expect(await service.publish(directory, null)).toMatchObject({
        status: 400, body: { code: "STATE_INVALID_REQUEST" },
      });
    }
    expect((await service.send(PUBLISH_STATE_SNAPSHOT_PATH)).status).toBe(405);
    expect((await service.send("/api/2026-12-27/unknown")).status).toBe(404);
  });
});

test("the listener reports ready, answers health and stops when its owner closes stdin", async () => {
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "../src/serve-state-api.ts"), "--port", String(port)], {
    cwd: repository, stdin: "pipe", stdout: "pipe", stderr: "ignore",
    env: { ...process.env, GITHUB_REPOSITORY: "owner/repo", GITHUB_TOKEN: "test-token" },
  });
  try {
    const reader = child.stdout.getReader();
    const decoder = new TextDecoder();
    let line = "";
    while (!line.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      line += decoder.decode(value, { stream: true });
    }
    expect(StateReadySchema.parse(JSON.parse(line))).toMatchObject({ port });
    const health = await fetch(`http://127.0.0.1:${port}${GET_STATE_HEALTH_PATH}`);
    expect(await health.json()).toMatchObject({ status: "ok" });
    child.stdin.end();
    expect(await child.exited).toBe(0);
  } finally {
    child.kill();
  }
});
