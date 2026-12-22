/** Does a file a period was built from stay the file it was when it was first read, until the caller may delete it? */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MaintenanceRefusal } from "../src/maintenance-refusal";
import { SourcePins, sha256Of } from "../src/maintenance/pin-maintenance-sources";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), "source-pins-"));
  roots.push(root);
  await mkdir(join(root, "state"));
  return root;
}
async function filed(root: string, path: string, text: string) {
  await writeFile(join(root, ...path.split("/")), text);
  const bytes = new TextEncoder().encode(text);
  return { path, tier: "raw", period: null, covers: "2026-12-01", bytes: bytes.byteLength, file_sha256: sha256Of(bytes) } as const;
}
async function refusal(run: Promise<unknown>): Promise<MaintenanceRefusal> {
  try { await run; } catch (error) {
    expect(error).toBeInstanceOf(MaintenanceRefusal);
    return error as MaintenanceRefusal;
  }
  throw new Error("expected a refusal");
}

const TARGET = "state/target.parquet";

test("a source that changed, vanished or stopped being a file is refused by name after the write", async () => {
  const root = await scratch();
  const pins = new SourcePins(root, TARGET, false);
  const changed = await filed(root, "state/changed.parquet", "one");
  const gone = await filed(root, "state/gone.parquet", "two");
  const swapped = await filed(root, "state/swapped.parquet", "three");
  for (const pin of [changed, gone, swapped]) pins.record(pin);
  await pins.verifyAll();

  await writeFile(join(root, "state", "changed.parquet"), "one, edited");
  expect(await refusal(pins.verifyAll())).toMatchObject({ reason: "changed-member", path: changed.path });
  await writeFile(join(root, "state", "changed.parquet"), "one");
  await rm(join(root, "state", "gone.parquet"));
  expect(await refusal(pins.verifyAll())).toMatchObject({ reason: "missing-local-member", path: gone.path });
  await writeFile(join(root, "state", "gone.parquet"), "two");
  await rm(join(root, "state", "swapped.parquet"));
  await mkdir(join(root, "state", "swapped.parquet"));
  expect(await refusal(pins.verifyAll())).toMatchObject({ reason: "malformed-member", path: swapped.path });
});

test("a path read twice must hold the same bytes both times, and the target says so in its own word", async () => {
  const root = await scratch();
  const pins = new SourcePins(root, TARGET, true);
  const first = await filed(root, "state/a.parquet", "same");
  pins.record(first);
  pins.record(first);
  expect(await refusal(Promise.resolve().then(() => pins.record({ ...first, file_sha256: sha256Of(new Uint8Array([1])) }))))
    .toMatchObject({ reason: "changed-member", path: first.path });
  const target = await filed(root, TARGET, "held");
  pins.record(target);
  expect(await refusal(Promise.resolve().then(() => pins.record({ ...target, bytes: target.bytes + 1 }))))
    .toMatchObject({ reason: "target-conflict", path: TARGET });
});

test("a file at the target is refused unless the caller named it, and a named one must not change", async () => {
  const root = await scratch();
  await expectNothingToGuard(root);
  await filed(root, TARGET, "a stranger");
  expect(await refusal(new SourcePins(root, TARGET, false).refuseUnnamedTarget()))
    .toMatchObject({ reason: "target-conflict", path: TARGET });
  expect(await refusal(new SourcePins(root, TARGET, false).verifyAll())).toMatchObject({ reason: "target-conflict" });

  const named = new SourcePins(root, TARGET, true);
  await named.refuseUnnamedTarget();
  named.record(await filed(root, TARGET, "a stranger"));
  await named.verifyAll();
  await writeFile(join(root, ...TARGET.split("/")), "replaced meanwhile");
  expect(await refusal(named.verifyAll())).toMatchObject({ reason: "target-conflict", path: TARGET });
});

/** With no file at the target there is nothing to guard, whether or not the caller named one. */
async function expectNothingToGuard(root: string) {
  const pins = new SourcePins(root, TARGET, false);
  await pins.refuseUnnamedTarget();
  await pins.verifyAll();
}
