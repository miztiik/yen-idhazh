/** How is every first-parent commit after the boundary recreated from its exact tree, with both its dates and identities kept? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { HistoryGitOutputRefused, readCommitSha } from "./run-history-git";
import type { HistoryGit } from "./run-history-git";

export type ReplayAbove =
  | { readonly status: "replayed"; readonly tip: string }
  // `commit` is the original commit that could not be recreated: a commit id, never text from the repository.
  | { readonly status: "refused"; readonly reason: "replay-refused"; readonly commit: string | null };

// A header's author or committer line: `Name <email> <seconds> <offset>`, the way git writes it. The `s` flag
// lets a name hold any character the object holds, as the Python pattern did.
const AUTHORSHIP = /^(.*) <([^<>]*)> ([0-9]+) ([+-][0-9]{4})$/s;
const TREE_ID = /^[0-9a-f]{40}$/;
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

type Authorship = { readonly name: string; readonly email: string; readonly date: string };

function readAuthorship(value: string | undefined): Authorship | null {
  const parsed = value === undefined ? null : AUTHORSHIP.exec(value);
  if (parsed === null || parsed[1]!.includes("\0") || parsed[2]!.includes("\0")) return null;
  return { name: parsed[1]!, email: parsed[2]!, date: `${parsed[3]} ${parsed[4]}` };
}

// One header and one message, split where git splits them: at the first blank line. The message stays bytes,
// so a replayed commit keeps it exactly whatever its encoding.
function splitCommitObject(object: Uint8Array): { readonly header: string; readonly message: Uint8Array } | null {
  for (let at = 0; at + 1 < object.length; at += 1) {
    if (object[at] !== 0x0a || object[at + 1] !== 0x0a) continue;
    try {
      return { header: STRICT_UTF8.decode(object.subarray(0, at)), message: object.subarray(at + 2) };
    } catch {
      return null;
    }
  }
  return null;
}

// Every key of a header once, the last one winning; a line that starts with a space continues the line
// above it (a signature, a merge tag), so it names no key.
function readHeader(header: string): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  for (const line of header.split("\n")) {
    const space = line.indexOf(" ");
    if (space > 0) keys.set(line.slice(0, space), line.slice(space + 1));
  }
  return keys;
}

// `git cat-file --batch` answers each id with `<id> commit <size>`, the object's bytes and a newline, or
// `<id> missing`. One process reads every commit, and a commit it could not give, or gave as another kind of
// object, is null.
export async function readCommitObjects(git: HistoryGit, commits: readonly string[]): Promise<readonly (Uint8Array | null)[]> {
  const answer = await git.require({
    subcommand: "cat-file", args: ["--batch"], input: new TextEncoder().encode(`${commits.join("\n")}\n`),
  });
  const objects: (Uint8Array | null)[] = [];
  let offset = 0;
  for (const commit of commits) {
    const end = answer.indexOf(0x0a, offset);
    if (end < 0) throw new HistoryGitOutputRefused("cat-file");
    const [id, type, size] = new TextDecoder().decode(answer.subarray(offset, end)).split(" ");
    offset = end + 1;
    if (id !== commit) throw new HistoryGitOutputRefused("cat-file");
    if (type === "missing") {
      objects.push(null);
      continue;
    }
    const length = Number(size);
    if (!Number.isSafeInteger(length) || length < 0 || offset + length > answer.length) throw new HistoryGitOutputRefused("cat-file");
    objects.push(type === "commit" ? answer.subarray(offset, offset + length) : null);
    offset += length + 1;
  }
  return objects;
}

/**
 * Recreate `commits` (first-parent commits, oldest first) on top of `onto`, each from its exact tree and with
 * its own author and committer, so a merge keeps the tree it was committed with and the tip's tree is the one
 * the old tip held. Nothing is moved: the commits are new objects until the caller points a branch at the tip.
 */
export async function replayHistoryAbove(
  git: HistoryGit, input: { readonly commits: readonly string[]; readonly onto: string },
): Promise<ReplayAbove> {
  if (!CommitShaSchema.safeParse(input.onto).success || input.commits.some(commit => !CommitShaSchema.safeParse(commit).success)) {
    return { status: "refused", reason: "replay-refused", commit: null };
  }
  if (input.commits.length === 0) return { status: "replayed", tip: input.onto };
  const objects = await readCommitObjects(git, input.commits);
  let parent = input.onto;
  for (const [position, original] of input.commits.entries()) {
    const refuse = (): ReplayAbove => ({ status: "refused", reason: "replay-refused", commit: original });
    const object = objects[position];
    const split = object === null || object === undefined ? null : splitCommitObject(object);
    if (split === null) return refuse();
    const header = readHeader(split.header);
    const tree = header.get("tree");
    const author = readAuthorship(header.get("author"));
    const committer = readAuthorship(header.get("committer"));
    if (tree === undefined || !TREE_ID.test(tree) || author === null || committer === null) return refuse();
    const created = await git.attempt({
      subcommand: "commit-tree",
      args: [tree, "-p", parent, "-F", "-"],
      env: {
        GIT_AUTHOR_NAME: author.name,
        GIT_AUTHOR_EMAIL: author.email,
        GIT_AUTHOR_DATE: author.date,
        GIT_COMMITTER_NAME: committer.name,
        GIT_COMMITTER_EMAIL: committer.email,
        GIT_COMMITTER_DATE: committer.date,
      },
      input: split.message,
      forwardOutput: true,
    });
    if (created.code !== 0) return refuse();
    parent = readCommitSha(new TextDecoder().decode(created.stdout), "commit-tree");
  }
  return { status: "replayed", tip: parent };
}
