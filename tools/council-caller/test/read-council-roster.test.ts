/** Does the council read a judge's declaration from the path its roster names? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { readCouncilRoster } from "../src/read-council-roster";

const ROOT = resolve(import.meta.dir, "../../..");

test("a judge the roster gives a declaration path is read from that path", async () => {
  const configRoot = join(ROOT, "backend", "var", `roster-${randomUUID()}`);
  try {
    await mkdir(join(configRoot, "judges", "own-folder"), { recursive: true });
    await writeFile(join(configRoot, "llm_council.json"), JSON.stringify({
      judge_names: ["own-folder-judge"], declaration_paths: { "own-folder-judge": "judges/own-folder/own-folder-judge.json" },
    }));
    await writeFile(join(configRoot, "judges", "own-folder", "own-folder-judge.json"),
      JSON.stringify({ lifecycle_status: "active", runs_model: false }));
    expect((await readCouncilRoster(configRoot)).active).toEqual(["own-folder-judge"]);
  } finally {
    await rm(configRoot, { recursive: true, force: true });
  }
});
