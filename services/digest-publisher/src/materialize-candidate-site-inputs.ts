/** Fill a private candidate build with only named inputs from its exact base. */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { validateInventory } from "../../../backend/digest-publication/src/record-digest-inventory";
import { checkControl, checkNamedCount } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import type { PublisherExecutionConfig } from "./prepare-publisher-execution-config";
import { resolveSiteStateInputsAtBase } from "./resolve-published-site-state-inputs";

const INVENTORY = "frontend/public/publication.json";
const PUBLIC = "frontend/public/";

async function stageNamedBaseFile(root: string, path: string, bytes: Buffer, signal?: AbortSignal) {
  const parts = path.split("/");
  let directory = root;
  for (const name of parts.slice(0, -1)) {
    directory = join(directory, name);
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    if (!(await lstat(directory)).isDirectory()) throw new Error(`Unsafe candidate build directory: ${path}`);
  }
  await writeFile(join(directory, parts.at(-1)!), bytes, { flag: "wx", mode: 0o600, signal });
}

export async function materializeCandidateSiteInputs(input: {
  snapshot: PublisherBaseSnapshot;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
  execution?: PublisherExecutionConfig;
}): Promise<{ digestRoot: string; stateRoot: string }> {
  const { snapshot, limits, control, execution } = input;
  checkControl(control);
  const root = snapshot.outputRoot;
  const at = await regularLedgerPath(root, INVENTORY, "file", () => new Error("Missing staged publication inventory"));
  if ((await lstat(at)).size > limits.maxFileBytes) throw new Error("Staged publication inventory exceeds the byte limit");
  const inventory = validateInventory(JSON.parse(await readFile(at, { encoding: "utf8", signal: control.signal })));
  const publicFiles = (inventory.entries ?? []).filter(entry => entry.root === "public")
    .map(entry => `${PUBLIC}${entry.path}`);
  const stateFiles = await resolveSiteStateInputsAtBase({
    snapshot, limits, candidate: { inventory, ...(execution === undefined ? {} : { execution }) },
  });
  const names = [...publicFiles, ...stateFiles];
  checkNamedCount(names, limits);
  const missing: string[] = [];
  for (const path of names) {
    checkControl(control);
    const info = await lstat(join(root, ...path.split("/")), { throwIfNoEntry: false });
    if (info === undefined) missing.push(path);
    else {
      await regularLedgerPath(root, path, "file", () => new Error(`Unsafe staged candidate file: ${path}`));
      if (info.size > limits.maxFileBytes) throw new Error(`Staged candidate file exceeds the byte limit: ${path}`);
    }
  }
  const entries = await snapshot.readNamed(missing);
  for (const [path, entry] of entries) {
    checkControl(control);
    if (entry === null) {
      if (path.startsWith(PUBLIC)) throw new Error(`Candidate inventory names an absent public file: ${path}`);
      continue;
    }
    await stageNamedBaseFile(root, path, entry.bytes, control.signal);
  }
  const stateRoot = join(root, "state");
  await mkdir(stateRoot, { recursive: true, mode: 0o700 });
  return { digestRoot: join(root, "frontend", "public", "digest"), stateRoot };
}
