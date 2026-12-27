/** Which committed config file does its contract refuse, or no check read at all? */
import { fileURLToPath } from "node:url";
import { changedConfigFiles, unlistedConfigFiles } from "./find-unlisted-config-files";
import { listConfigFiles, runConfigChecks } from "./list-config-checks";
import { openConfigTree } from "./read-config-tree";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const tree = openConfigTree(root);
const refusals = await runConfigChecks(tree);
const listed = await listConfigFiles(tree).catch(() => null);
const { BASE = "", HEAD = "" } = process.env;
// A new branch's push event carries a sentinel of zeros for its old tip.
if (listed === null) refusals.push("config list: a committed list of files could not be read");
else if (BASE && HEAD && !/^0{40}$/.test(BASE)) {
  for (const file of unlistedConfigFiles(changedConfigFiles(root, BASE, HEAD), new Set(listed))) {
    refusals.push(`config/${file}: no check reads it; add it to a check under tools/check-config/src/checks/`);
  }
} else console.log("No commit range was supplied, so new files under config/ were not looked for.");

for (const refusal of refusals) console.error(refusal);
if (refusals.length > 0) process.exitCode = 1;
else console.log(`Every listed config file keeps its contract (${listed!.length} files).`);
