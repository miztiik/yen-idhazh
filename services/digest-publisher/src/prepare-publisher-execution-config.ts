/** Which configuration bytes belong to the Publisher's trusted execution revision? */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Settings } from "../../cluster-stories/src/declare-cluster-settings";
import { SETTINGS_FILE } from "../../cluster-stories/src/load-cluster-settings";
import { checkControl, checkNamedCount, namedPath, PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

const paths = [
  "config/idhazh.json", "config/ledgers.json", "config/sources.json", "config/appearance.json",
  "config/taxonomy.json", "config/watchlist.json", SETTINGS_FILE,
  "config/model-guardrails-canaries.json",
  "config/digest-publisher-console.json",
  "config/gardener/compact-story-clusters.json", "config/gardener/config/idhazh_gardener.json",
] as const;
const held = new WeakMap<object, { snapshot: PublisherBaseSnapshot; revision: string; root: string }>();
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
  const copied = new Map<string, Uint8Array>();
  async function copy(path: string) {
    const entry = entries.get(path) ?? await git.entry(path);
    if (entry === null) return;
    const bytes = await git.read(entry);
    total += bytes.byteLength;
    if (total > input.limits.maxTotalBytes) throw new Error("Execution configuration exceeds its byte limit");
    const destination = join(root, ...namedPath(path).split("/"));
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    await writeFile(destination, bytes, { flag: "wx", mode: 0o600, signal: input.control.signal });
    copied.set(path, bytes);
  }
  for (const path of paths) await copy(path);
  const settingsBytes = copied.get(SETTINGS_FILE);
  if (!settingsBytes) throw new Error("Execution revision has no cluster settings");
  const settings = Settings.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(settingsBytes)));
  const recipe = namedPath(settings.recipe_file);
  if (!recipe.startsWith("config/") || copied.has(recipe)) throw new Error("Invalid committed cluster recipe path");
  checkNamedCount([...paths, recipe], input.limits);
  await copy(recipe);
  if (!copied.has(recipe)) throw new Error("Execution revision has no cluster recipe");
  checkControl(input.control);
  const result = Object.freeze({ revision: git.commit });
  held.set(result, { snapshot: input.snapshot, revision: git.commit, root });
  return result;
}

export function readPublisherExecutionConfig(input: {
  snapshot: PublisherBaseSnapshot;
  config: PublisherExecutionConfig;
}) {
  const value = held.get(input.config);
  if (!value || value.snapshot !== input.snapshot || value.revision !== input.config.revision) {
    throw new Error("Execution configuration requires its verified snapshot");
  }
  return { root: value.root, configRoot: join(value.root, "config"), revision: value.revision };
}
