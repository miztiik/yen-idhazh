/** How is a file of a given state tree named, the way a reader of the repository would find it? */
import { resolve, sep } from "node:path";
import { STATE_DIRNAME } from "./name-ledger-folders";

/**
 * Turns a path relative to `stateRoot` into the form that may leave the process: from the deepest folder named
 * `state` at or above the root, so a checkout's own tree and a trial tree inside it both read as `state/...`. A root
 * under no folder of that name is shown as `state/<path>`. Never a drive letter or a home folder.
 */
export function shownPathsOf(stateRoot: string): (path: string) => string {
  const parts = resolve(stateRoot).split(sep);
  const at = parts.lastIndexOf(STATE_DIRNAME);
  const prefix = at === -1 ? STATE_DIRNAME : parts.slice(at).join("/");
  return path => `${prefix}/${path}`;
}
