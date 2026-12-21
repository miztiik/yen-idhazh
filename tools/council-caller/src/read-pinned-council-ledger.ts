/** Read only named ledger objects from the invocation's selected Git tree. */
import { createHash } from "node:crypto";
import { RelPathSchema } from "@idhazh/common-contracts";
import {
  CouncilLedgerSourceCorrupt, CouncilLedgerSourceMissing, openCouncilLedgerReader,
} from "@idhazh/ledger-file-writer";
import type { CouncilLedgerSource } from "@idhazh/ledger-file-writer";

type Entry = { mode: string; type: string; object: string };
const FULL_OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const tempGitVariables = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX",
];

export async function openPinnedCouncilLedger(input: {
  root: string; configRoot: string; commit: string; signal: AbortSignal;
}) {
  const { root, configRoot, commit, signal } = input;
  const env = {
    ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_LITERAL_PATHSPECS: "1",
  } as NodeJS.ProcessEnv;
  for (const key of tempGitVariables) delete env[key];
  async function git(args: string[]) {
    signal.throwIfAborted();
    const child = Bun.spawn(["git", ...args], {
      cwd: root, env, signal, stdout: "pipe", stderr: "ignore", stdin: "ignore",
    });
    const [bytes, status] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited]);
    signal.throwIfAborted();
    return { bytes: Buffer.from(bytes), status };
  }
  async function requireGit(...args: string[]) {
    const result = await git(args);
    if (result.status !== 0) throw new CouncilLedgerSourceMissing("Pinned Council source tree could not be read");
    return result.bytes;
  }
  if (!FULL_OID.test(commit) || (await requireGit("rev-parse", "--verify", "HEAD^{commit}")).toString().trim() !== commit) {
    throw new CouncilLedgerSourceCorrupt("The Council checkout differs from its pinned invocation commit");
  }
  const [fetch, push] = await Promise.all([
    requireGit("remote", "get-url", "--all", "origin"),
    requireGit("remote", "get-url", "--push", "--all", "origin"),
  ]);
  if (!/^[^\r\n]+\r?\n$/.test(fetch.toString()) || !fetch.equals(push)) {
    throw new CouncilLedgerSourceCorrupt("Council requires one matching fetch and push origin");
  }

  function entries(bytes: Buffer) {
    const lines = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const found = new Map<string, Entry>();
    for (const line of lines.split("\0").filter(Boolean)) {
      const match = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40}|[a-f0-9]{64})\t([^\r\n]+)$/.exec(line);
      if (match === null || found.has(match[4]!)) throw new CouncilLedgerSourceCorrupt("Invalid Council Git tree entry");
      const [, mode, type, object, name] = match;
      found.set(name!, { mode: mode!, type: type!, object: object! });
    }
    return found;
  }
  const treeAt = new Map<string, Promise<Entry | undefined>>([
    ["", Promise.resolve({ mode: "040000", type: "tree", object: commit })],
  ]);
  function entry(path: string): Promise<Entry | undefined> {
    const cached = treeAt.get(path);
    if (cached !== undefined) return cached;
    const separator = path.lastIndexOf("/");
    const name = path.slice(separator + 1);
    const lookup = (async () => {
      const parent = await entry(separator < 0 ? "" : path.slice(0, separator));
      if (parent === undefined) return undefined;
      if (parent.mode !== "040000" || parent.type !== "tree") {
        throw new CouncilLedgerSourceCorrupt("A pinned Council source parent is not a directory");
      }
      const found = entries(await requireGit("ls-tree", "-z", parent.object, "--", name));
      if (found.size > 1 || (found.size === 1 && !found.has(name))) {
        throw new CouncilLedgerSourceCorrupt("Git did not return the exact Council source entry");
      }
      return found.get(name);
    })();
    treeAt.set(path, lookup);
    return lookup;
  }
  const blobAt = new Map<string, Promise<Buffer>>();
  function readBlob(object: string) {
    const saved = blobAt.get(object);
    if (saved !== undefined) return saved;
    const read = (async () => {
      let result = await git(["cat-file", "blob", object]);
      if (result.status !== 0) {
        const fetched = await git([
          "-c", "fetch.negotiationAlgorithm=noop", "fetch", "--quiet", "--no-tags", "--no-write-fetch-head",
          "--recurse-submodules=no", "--refetch", "--filter=blob:none", "origin", object,
        ]);
        if (fetched.status === 0) result = await git(["cat-file", "blob", object]);
      }
      if (result.status !== 0) throw new CouncilLedgerSourceMissing("A named Council archive blob is unavailable");
      const digest = createHash(object.length === 40 ? "sha1" : "sha256")
        .update(`blob ${result.bytes.length}\0`).update(result.bytes).digest("hex");
      if (digest !== object) throw new CouncilLedgerSourceCorrupt("Pinned Council source bytes differ from the tree");
      return result.bytes;
    })();
    blobAt.set(object, read);
    return read;
  }
  const source: CouncilLedgerSource = {
    pinned: true,
    async read(path) {
      const found = await entry(`state/${RelPathSchema.parse(path)}`);
      if (found === undefined) return undefined;
      if (found.mode !== "100644" || found.type !== "blob") {
        throw new CouncilLedgerSourceCorrupt("A pinned Council source is not a plain Git blob");
      }
      return readBlob(found.object);
    },
    async members(day) {
      const path = `state/${RelPathSchema.parse(day)}`;
      const found = await entry(path);
      if (found === undefined) return [];
      if (found.type !== "tree" || found.mode !== "040000") {
        throw new CouncilLedgerSourceCorrupt("A pinned Council raw day is not a directory");
      }
      const children = entries(await requireGit("ls-tree", "-z", found.object));
      // A day lists plain files only: whatever else the tree holds there is a fault of the tree, not of any ledger's bytes.
      for (const [name, child] of children) {
        if (child.mode !== "100644" || child.type !== "blob") {
          throw new CouncilLedgerSourceCorrupt("A pinned Council raw day member is not a plain Git blob");
        }
        treeAt.set(`${path}/${name}`, Promise.resolve(child));
      }
      return [...children.keys()];
    },
  };
  return openCouncilLedgerReader(root, configRoot, source);
}
