/** Does the current recipe match both committed files and the owned listener? */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  identifyClusterRecipe, loadClusterRecipe, loadClusterSettings, SETTINGS_FILE,
} from "../../cluster-stories/src/load-cluster-settings";
import type { Recipe } from "../../cluster-stories/src/declare-cluster-contracts";

const exec = promisify(execFile);
const gitVariables = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_INDEX_VERSION",
  "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX",
];

async function assertCommitted(root: string, path: string, maxBytes: number): Promise<void> {
  const env: NodeJS.ProcessEnv = {
    ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0",
  };
  for (const name of gitVariables) delete env[name];
  const [{ stdout }, working] = await Promise.all([
    exec("git", ["cat-file", "blob", `HEAD:${path}`], {
      cwd: root, env, encoding: "buffer", maxBuffer: maxBytes, windowsHide: true,
    }),
    readFile(join(root, ...path.split("/"))),
  ]);
  if (!Buffer.from(stdout).equals(working)) throw new Error("Cluster recipe configuration is not committed");
}

export async function verifyCommittedStoryRecipe(input: {
  root: string;
  maxBytes: number;
  historyRecipeSha256: string;
  listenerRecipeSha256: string;
  listenerRecipe: Recipe;
}): Promise<void> {
  const settings = await loadClusterSettings(join(input.root, ...SETTINGS_FILE.split("/")));
  const recipe = await loadClusterRecipe(input.root, settings);
  await Promise.all([
    assertCommitted(input.root, SETTINGS_FILE, input.maxBytes),
    assertCommitted(input.root, settings.recipe_file, input.maxBytes),
  ]);
  verifyRecipe(recipe, input);
}

export async function verifyStoryRecipeSnapshot(input: {
  root: string;
  historyRecipeSha256: string;
  listenerRecipeSha256: string;
  listenerRecipe: Recipe;
}): Promise<void> {
  const settings = await loadClusterSettings(join(input.root, ...SETTINGS_FILE.split("/")));
  const recipe = await loadClusterRecipe(input.root, settings);
  verifyRecipe(recipe, input);
}

function verifyRecipe(recipe: Recipe, input: {
  historyRecipeSha256: string; listenerRecipeSha256: string; listenerRecipe: Recipe;
}) {
  const recipeSha = identifyClusterRecipe(recipe);
  if (recipeSha !== input.historyRecipeSha256 || recipeSha !== input.listenerRecipeSha256
    || !isDeepStrictEqual(recipe, input.listenerRecipe)) {
    throw new Error("Story history, committed recipe, and owned cluster listener differ");
  }
}
