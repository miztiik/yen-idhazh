/** Where do git's own words go during a history rewrite, and how many of them are kept? */
import { appendFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";

// In the rewrite server's evidence directory; the history job uploads it for the operator to read.
export const GIT_DIAGNOSTICS_FILE = "git-diagnostics.log";
const TRUNCATED = "[truncated]\n";

/**
 * A sink for one run that appends what git said to `file`. After `maxBytes` of git's words it writes its own
 * `[truncated]` line and keeps nothing more. Git's words can name a remote, a branch or a commit subject, so this
 * file is the only place they go: never a reply or a log line. A file an earlier run left is removed first, so the
 * file holds this run's words only, and a run git said nothing in leaves no file.
 */
export function createGitDiagnosticsSink(file: string, maxBytes: number): (text: string) => void {
  rmSync(file, { force: true });
  let room = maxBytes;
  let cut = false;
  return (text: string): void => {
    if (cut || text.length === 0) return;
    const bytes = Buffer.from(text, "utf8");
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, bytes.subarray(0, room));
    if (bytes.byteLength <= room) {
      room -= bytes.byteLength;
      return;
    }
    cut = true;
    appendFileSync(file, `\n${TRUNCATED}`);
  };
}
