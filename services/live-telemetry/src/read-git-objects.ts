/** Which object does each name hold in one commit? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";

/** Null where the commit holds nothing at the name. Reads no file content. */
export async function readObjects(git: GitRun, commit: string, names: readonly string[]): Promise<(string | null)[]> {
  if (names.length === 0) return [];
  const queries = names.map(name => `${commit}:${name}`);
  const replies = (await gitText(git, ["cat-file", "--batch-check=%(objectname)"], {
    input: queries.map(query => `${query}\n`).join(""),
  })).split("\n").slice(0, -1);
  if (replies.length !== queries.length) throw new Error("Git answered a different number of objects than were asked about");
  return replies.map((reply, at) => reply === `${queries[at]} missing` ? null : CommitShaSchema.parse(reply));
}
