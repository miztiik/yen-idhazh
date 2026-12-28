/** Which committed knobs, registry entries and owned files do the task declarations have to agree with? */
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { z } from "zod";
import { APP_CONFIG_FILE, readConfigContract } from "./read-config-contract";
import { readLedgerCatalog } from "./read-ledger-catalog";

const APPEARANCE_CONFIG_FILE = "appearance.json";

// Only the knobs a declaration is held to. Each file's own contract holds the rest; these keys are read with the
// bounds that contract states, and a missing one is refused rather than defaulted here.
const AppKnobsSchema = z.object({
  collect: z.object({ seen_window_days: z.int().min(1), published_window_days: z.int() }),
  lens_weights: z.object({ window_days: z.int().min(1) }),
  similarity: z.object({ holdout_reach_days: z.int().min(1) }),
  retention: z.object({ image_months: z.int().min(-1) }),
});
const AppearanceKnobsSchema = z.object({
  console: z.object({ max_window_days: z.int().min(1), window_presets: z.array(z.int().min(1)).min(1) }),
});

export type AppKnobs = z.infer<typeof AppKnobsSchema>;
export type ConsoleKnobs = z.infer<typeof AppearanceKnobsSchema>["console"];

export type DeclarationFacts = Readonly<{
  app: AppKnobs;
  console: ConsoleKnobs;
  catalog: LedgerCatalog;
  // The owned paths that are files in the checkout, not folders.
  ownedFiles: ReadonlySet<string>;
}>;

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw error;
  }
}

/** The facts for `tasks`: two config files, the ledger registry, and one look at each path a task owns. */
export async function readDeclarationFacts(configRoot: string, tasks: ReadonlyMap<string, TaskPolicy>): Promise<DeclarationFacts> {
  const app = await readConfigContract(configRoot, APP_CONFIG_FILE, AppKnobsSchema);
  const catalog = await readLedgerCatalog(configRoot);
  const appearance = await readConfigContract(configRoot, APPEARANCE_CONFIG_FILE, AppearanceKnobsSchema);
  const owned = [...new Set([...tasks.values()].flatMap(policy => policy.owns))];
  const repoRoot = dirname(configRoot);
  const found = await Promise.all(owned.map(folder => isFile(join(repoRoot, ...folder.split("/")))));
  return { app, console: appearance.console, catalog, ownedFiles: new Set(owned.filter((_folder, index) => found[index])) };
}
