/** Does each rule a path of a shard's commit can break give its own closed word and the first path in path order, and is the order of the rules fixed? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { checkShardOperations } from "../src/check-shard-operations";
import type { ShardOperations } from "../src/check-shard-operations";
import type { ShardClaims } from "../src/decide-shard-claims";
import { makeCheckout, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const RECORD = "state/raw/gardener/2026/09/27/record.json";
const CLAIMS: ShardClaims = { write: ["state/old", "state/raw/gardener"], delete: ["state/old"] };
const FILES = {
  [RECORD]: "record\n", "state/old/new.txt": "new\n", "state/old/a-dir/x.txt": "x\n", "state/old/b-dir/x.txt": "x\n", "docs/readme.md": "docs\n",
};

let root: string;
beforeAll(async () => {
  root = await makeCheckout(FILES);
});

type Refusal = readonly [id: string, path: string | null] | null;
type Case = readonly [label: string, operations: Partial<ShardOperations> & { listed?: readonly string[] }, expected: Refusal];
const check = async (operations: Case[1]): Promise<Refusal> => {
  const { writes = [], deletions = [], listed = deletions } = operations;
  const refused = await checkShardOperations({ root, operations: { writes, deletions }, listed: new Set(listed), claims: CLAIMS });
  return refused === null ? null : [refused.id, refused.path];
};

describe("a shard whose paths break no rule", () => {
  test("is not refused: files inside the claims that exist, and deletions that are listed, inside the claims and gone", async () => {
    expect(await check({ writes: [RECORD, "state/old/new.txt"], deletions: ["state/old/gone.txt", "state/old/older.txt"] })).toBeNull();
  });
});

describe("a shard whose path breaks a rule", () => {
  const CASES: readonly Case[] = [
    ["a write with a space in its name, which no reply or command can carry", { writes: ["state/old/a file.txt"] }, ["landing-integrity", "state/old/a file.txt"]],
    ["a write inside .git, which the delivery refuses", { writes: ["state/old/.git/config"] }, ["landing-integrity", "state/old/.git/config"]],
    ["a write and a path inside it, so one of them is a folder", { writes: ["state/old/a-dir", "state/old/a-dir/x.txt"] }, ["landing-integrity", "state/old/a-dir"]],
    ["a deletion the commit listing never held", { deletions: ["state/old/gone.txt"], listed: [] }, ["deletion-unlisted", "state/old/gone.txt"]],
    ["a write outside every folder its tasks may write into", { writes: ["README.md"] }, ["path-outside-claims", "README.md"]],
    ["a write into a folder whose name only starts like a claimed one", { writes: ["state/older/x.txt"] }, ["path-outside-claims", "state/older/x.txt"]],
    ["a deletion from a folder its tasks may write into but not delete from", { deletions: ["state/raw/gardener/2026/09/27/old.json"] }, ["path-outside-claims", "state/raw/gardener/2026/09/27/old.json"]],
    ["a folder as a write, which would stand for every file inside it", { writes: ["state/old/a-dir"] }, ["operation-is-folder", "state/old/a-dir"]],
    ["a folder as a deletion", { deletions: ["state/old/a-dir"] }, ["operation-is-folder", "state/old/a-dir"]],
    ["a write that is not in the checkout", { writes: ["state/old/missing.txt"] }, ["landing-integrity", "state/old/missing.txt"]],
    ["a deletion whose file is still in the checkout", { deletions: ["state/old/new.txt"] }, ["landing-integrity", "state/old/new.txt"]],
  ];

  test.each(CASES)("%s is refused with its own word and the path", async (_label, operations, expected) => {
    expect(await check(operations)).toEqual(expected);
  });
});

describe("a shard whose paths break more than one rule", () => {
  const CASES: readonly Case[] = [
    ["a path no reply can carry before an unlisted deletion", { writes: ["state/old/a file.txt"], deletions: ["state/old/gone.txt"], listed: [] }, ["landing-integrity", "state/old/a file.txt"]],
    ["an unlisted deletion before a write outside the claims", { writes: ["README.md"], deletions: ["state/old/gone.txt"], listed: [] }, ["deletion-unlisted", "state/old/gone.txt"]],
    ["a path outside the claims before a folder", { writes: ["docs"] }, ["path-outside-claims", "docs"]],
    ["the first of two paths outside the claims, in path order", { writes: ["state/zzz.txt", "README.md"] }, ["path-outside-claims", "README.md"]],
    ["a folder before a write that is missing, though the missing one sorts first", { writes: ["state/old/a-missing.txt", "state/old/b-dir"] }, ["operation-is-folder", "state/old/b-dir"]],
    ["the first of two folders, in path order", { writes: ["state/old/b-dir", "state/old/a-dir"] }, ["operation-is-folder", "state/old/a-dir"]],
  ];

  test.each(CASES)("%s: the first rule's word and the first path in path order", async (_label, operations, expected) => {
    expect(await check(operations)).toEqual(expected);
  });
});
