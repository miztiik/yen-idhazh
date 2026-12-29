/** Does the Gardener's one-key reading of these settings still name this package's `dataset_root`, and hold it to the same pattern? */
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { CORPUS_SETTINGS_PATH, CorpusSettingsSchema } from "../src/load-corpus-settings";
import {
  DATASET_ROOT_KEY, DATASET_ROOT_PATTERN, HARVEST_SETTINGS_FILE, readCorpusDatasetRoot,
} from "../../gardener/src/read-squash-checkpoint-location";

// The Gardener's history check locates the squash checkpoint through one key of these settings, and it
// reads that key by name and does not parse the settings through this contract: a setting it does not use
// must be free to change. So the name, the file and the folder pattern it spells are held to this contract here.
test("the file, the key and the pattern the Gardener reads are this contract's", () => {
  expect(HARVEST_SETTINGS_FILE).toBe(CORPUS_SETTINGS_PATH);
  expect(DATASET_ROOT_KEY in CorpusSettingsSchema.shape).toBe(true);
  for (const root of [
    "corpus/harvested-articles", "corpus/a", "corpus/a1-b2-c3", "corpus/A", "corpus/a/b", "corpus/", "corpus/1a", "corpus/a--b",
    "corpus/a-", "elsewhere/a", "corpus", "",
  ]) {
    expect(DATASET_ROOT_PATTERN.test(root)).toBe(CorpusSettingsSchema.shape.dataset_root.safeParse(root).success);
  }
});

test("settings accept a dataset root only as one folder inside the corpus", () => {
  const shape = CorpusSettingsSchema.shape.dataset_root;
  expect(shape.safeParse("corpus/other-articles").success).toBe(true);
  for (const root of ["corpus", "corpus/../elsewhere", "corpus/nested/parts", "corpus\\windows", "/corpus/absolute",
    "corpus/trailing\n", null]) {
    expect(shape.safeParse(root).success, JSON.stringify(root)).toBe(false);
  }
});

test("the committed settings locate the same corpus folder for both readers", async () => {
  const repository = fileURLToPath(new URL("../../../", import.meta.url));
  const committed = CorpusSettingsSchema.parse(await Bun.file(new URL(`../../../${CORPUS_SETTINGS_PATH}`, import.meta.url)).json());
  expect(await readCorpusDatasetRoot(repository)).toBe(committed.dataset_root);
});
