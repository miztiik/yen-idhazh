/** Do two commits differ only in data and documentation that publication may take without new CI proof? */
import {
  CommitShaSchema, CORPUS_ACTIVE_DIRECTORY, CORPUS_CHECKPOINT_NAME, CORPUS_DATASET_ROOT_PATTERN,
  CORPUS_DIRECTORY, CORPUS_MANIFEST_NAME, CORPUS_SETTINGS_PATH,
} from "@idhazh/common-contracts";
import type { PagesConfig } from "./load-pages-config";

const TREE_MODE = "040000";
const FILE_MODE = "100644";
const MISSING_MODE = "000000";
const ZERO_ID = "0".repeat(40);
const CHANGE_LINE = /^:(\d{6}) (\d{6}) (\S+) (\S+) \S+\t(.*)$/;

export type GitRun = (args: readonly string[], input?: string) => Promise<Readonly<{ code: number; stdout: string }>>;
export type UnusableEvidence = "anchor_unavailable" | "corpus_config_invalid";

export function createGitRunner(options: { root: string; timeoutMs: number; signal?: AbortSignal }): GitRun {
  return async (args, input) => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const child = Bun.spawn(["git", ...args], {
      cwd: options.root, stdin: new TextEncoder().encode(input ?? ""), stdout: "pipe", stderr: "ignore",
      signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
    });
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    if (timeout.aborted) throw new Error("Git exceeded its publication time limit");
    return { code, stdout };
  };
}

type Changes = ReadonlyMap<string, readonly [string, string]>;

/** Compares only named tree levels, never the contents of generated data or source directories. */
export function createPublishedCodeComparer(input: {
  git: GitRun;
  dataOnly: PagesConfig["data_only"];
  unusable: (reason: UnusableEvidence, commit: string) => void;
}) {
  const { git, dataOnly, unusable } = input;
  const rootEntries = new Map<string, string>([
    ...dataOnly.directories.map(name => [name, TREE_MODE] as const),
    ...Object.keys(dataOnly.partial_directories).map(name => [name, TREE_MODE] as const),
    [CORPUS_DIRECTORY, TREE_MODE],
    ...dataOnly.files.map(name => [name, FILE_MODE] as const),
  ]);

  async function emptyTree(): Promise<string> {
    const made = await git(["mktree"], "");
    if (made.code !== 0) throw new Error("Could not name the empty tree");
    return made.stdout.trim();
  }

  // Null means the trees differ somewhere the allowed entries do not cover.
  async function treeChanges(older: string, newer: string, allowed: ReadonlyMap<string, string>): Promise<Changes | null> {
    const from = older === ZERO_ID ? await emptyTree() : older;
    const to = newer === ZERO_ID ? await emptyTree() : newer;
    const compared = await git(["diff-tree", "--no-commit-id", "--no-abbrev", "--no-renames", "--no-ext-diff", from, to]);
    if (compared.code !== 0) throw new Error("Could not compare publication code with its evidence");
    const lines = compared.stdout.split("\n").filter(line => line !== "");
    if (lines.length > allowed.size) return null;
    const changes = new Map<string, readonly [string, string]>();
    for (const line of lines) {
      const found = CHANGE_LINE.exec(line);
      if (found === null) throw new Error("Could not read the publication tree comparison");
      const [, oldMode, newMode, oldId, newId, name] = found as unknown as [string, string, string, string, string, string];
      const mode = allowed.get(name);
      if (mode === undefined || changes.has(name)
        || (oldMode !== mode && oldMode !== MISSING_MODE) || (newMode !== mode && newMode !== MISSING_MODE)
        || !CommitShaSchema.safeParse(oldId).success || !CommitShaSchema.safeParse(newId).success) {
        return null;
      }
      changes.set(name, [oldId, newId]);
    }
    return changes;
  }

  async function corpusDataOnly(older: string, newer: string, tip: string): Promise<boolean> {
    const settings = await git(["show", `${tip}:${CORPUS_SETTINGS_PATH}`]);
    let root: unknown;
    try { root = settings.code === 0 ? (JSON.parse(settings.stdout) as { dataset_root?: unknown }).dataset_root : undefined; }
    catch { root = undefined; }
    if (typeof root !== "string" || !CORPUS_DATASET_ROOT_PATTERN.test(root)) {
      unusable("corpus_config_invalid", tip);
      return false;
    }
    const dataset = root.slice(CORPUS_DIRECTORY.length + 1);
    const changes = await treeChanges(older, newer, new Map([[dataset, TREE_MODE]]));
    if (changes === null) return false;
    const changed = changes.get(dataset);
    return changed === undefined || await treeChanges(changed[0], changed[1], new Map([
      [CORPUS_ACTIVE_DIRECTORY, TREE_MODE], [CORPUS_MANIFEST_NAME, FILE_MODE], [CORPUS_CHECKPOINT_NAME, FILE_MODE],
    ])) !== null;
  }

  return async function sameCode(anchor: string, tip: string): Promise<boolean> {
    CommitShaSchema.parse(anchor);
    CommitShaSchema.parse(tip);
    if (anchor === tip) return true;
    if ((await git(["cat-file", "-e", `${anchor}^{commit}`])).code !== 0
      && (await git(["fetch", "--quiet", "--no-tags", "--depth=1", "origin", anchor])).code !== 0) {
      unusable("anchor_unavailable", anchor);
      return false;
    }
    const changes = await treeChanges(`${anchor}^{tree}`, `${tip}^{tree}`, rootEntries);
    if (changes === null) return false;
    for (const [directory, children] of Object.entries(dataOnly.partial_directories)) {
      const changed = changes.get(directory);
      if (changed !== undefined
        && await treeChanges(changed[0], changed[1], new Map(children.map(name => [name, TREE_MODE]))) === null) {
        return false;
      }
    }
    const corpus = changes.get(CORPUS_DIRECTORY);
    return corpus === undefined || await corpusDataOnly(corpus[0], corpus[1], tip);
  };
}
