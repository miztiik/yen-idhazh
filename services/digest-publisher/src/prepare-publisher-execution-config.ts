/** Which configuration bytes belong to the Publisher's trusted execution revision? */
import { constants } from "node:fs";
import { mkdir, open, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { Settings } from "../../cluster-stories/src/declare-cluster-settings";
import { SETTINGS_FILE } from "../../cluster-stories/src/load-cluster-settings";
import { SEARCH_SETTINGS_PATH } from "../../text-encoder/src/load-search-config";
import { checkControl, checkNamedCount, namedPath, PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

const processPaths = [
  "config/idhazh.json", "config/hono-server.json", "config/top-stories.json", SEARCH_SETTINGS_PATH, SETTINGS_FILE,
] as const;
const paths = [
  ...processPaths, "config/ledgers.json", "config/sources.json", "config/appearance.json",
  "config/taxonomy.json", "config/watchlist.json", "config/data-delivery.json",
  "config/judges/model-guardrails/alarm-canaries.json", "config/judges/model-guardrails/model-selection-canaries.json",
  "config/digest-publisher-console.json", "config/feed-ingest-plan.json",
  "config/gardener/compact-story-clusters.json", "config/gardener/config/idhazh_gardener.json",
] as const;
const held = new WeakMap<object, {
  snapshot: PublisherBaseSnapshot; revision: string; root: string; recipe: string;
  copied: ReadonlyMap<string, Buffer>;
}>();
export type PublisherExecutionConfig = Readonly<{ revision: string }>;

export async function preparePublisherExecutionConfig(input: {
  snapshot: PublisherBaseSnapshot;
  revision: string;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}): Promise<PublisherExecutionConfig> {
  const git = await PublisherBaseGit.fromCheckedOutCommit(
    input.snapshot.repositoryRoot, input.revision, input.control, input.limits,
  );
  const root = join(input.snapshot.scratchRoot, "execution-config");
  await mkdir(root, { mode: 0o700 });
  let total = 0;
  const entries = await git.entries(paths);
  const blobs = await git.readMany([...entries.values()].flatMap(entry => entry === null ? [] : [entry]));
  const copied = new Map<string, Buffer>();
  async function copy(path: string, bytes: Buffer) {
    checkControl(input.control);
    total += bytes.byteLength;
    if (total > input.limits.maxTotalBytes) throw new Error("Execution configuration exceeds its byte limit");
    const destination = join(root, ...namedPath(path).split("/"));
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    await writeFile(destination, bytes, { flag: "wx", mode: 0o600, signal: input.control.signal });
    copied.set(path, bytes);
  }
  for (const path of paths) {
    const entry = entries.get(path);
    if (entry != null) await copy(path, blobs.get(entry.oid)!);
  }
  const settingsBytes = copied.get(SETTINGS_FILE);
  if (!settingsBytes) throw new Error("Execution revision has no cluster settings");
  const settings = Settings.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(settingsBytes)));
  const recipe = namedPath(settings.recipe_file);
  if (!recipe.startsWith("config/") || copied.has(recipe)) throw new Error("Invalid committed cluster recipe path");
  checkNamedCount([...paths, recipe], input.limits);
  const recipeEntry = await git.entry(recipe);
  if (recipeEntry === null) throw new Error("Execution revision has no cluster recipe");
  await copy(recipe, await git.read(recipeEntry));
  checkControl(input.control);
  const result = Object.freeze({ revision: git.commit });
  held.set(result, { snapshot: input.snapshot, revision: git.commit, root, recipe, copied });
  return result;
}

type ConfigScope = {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
};

function requireSnapshotConfig(input: ConfigScope) {
  const value = held.get(input.config);
  if (!value || value.snapshot !== input.snapshot || value.revision !== input.config.revision) {
    throw new Error("Execution configuration requires its verified snapshot");
  }
  return value;
}

export function readPublisherExecutionConfig(input: ConfigScope) {
  const value = requireSnapshotConfig(input);
  return { root: value.root, configRoot: join(value.root, "config"), revision: value.revision };
}

/** Some owned processes resolve assets from the checkout; verify their named configuration before starting them. */
export async function requirePublisherProcessConfig(input: ConfigScope & { control: PublisherBaseControl }) {
  const value = requireSnapshotConfig(input);
  for (const path of [...processPaths, value.recipe]) {
    checkControl(input.control);
    const expected = value.copied.get(path);
    if (expected === undefined) throw new Error(`Execution revision has no process configuration: ${path}`);
    const failure = () => new Error(`Checkout process configuration differs from execution revision: ${path}`);
    const target = await regularLedgerPath(input.snapshot.repositoryRoot, path, "file", failure);
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== expected.length) throw failure();
      const bytes = Buffer.alloc(expected.length + 1);
      let total = 0;
      while (total < bytes.length) {
        checkControl(input.control);
        const { bytesRead } = await handle.read(bytes, total, bytes.length - total, total);
        if (bytesRead === 0) break;
        total += bytesRead;
      }
      if (!bytes.subarray(0, total).equals(expected)) throw failure();
    } finally {
      await handle.close();
    }
  }
}
