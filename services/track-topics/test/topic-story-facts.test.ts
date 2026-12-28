/** Does a topic run take exactly the story facts the digest runs uploaded and no snapshot has taken yet? */
import { afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { StoryFacts } from "@idhazh/common-contracts";
import type { GhRun } from "../src/call-github-cli";
import { loadTopicFactSettings } from "../src/declare-fact-settings";
import { gatherStoryFacts } from "../src/gather-story-facts";
import { listConsumedFacts } from "../src/link-with-story-facts";
import { storyFacts } from "./state-story-facts";

const repository = resolve(import.meta.dir, "../../..");
const scratch = join(repository, "backend/var/topic-facts-test", randomUUID());
afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const NOW = new Date("2026-12-24T12:00:00Z");
const lines = (...rows: (StoryFacts | string)[]) =>
  rows.map(row => typeof row === "string" ? row : JSON.stringify(row)).join("\n") + "\n";
const artifact = (id: number, name = `story-facts-11-1-${id}`, expired = false) => ({ id, name, expired });

test("new facts artifacts of this repository's digest runs are read, newest line last, and failures counted", async () => {
  const downloads: Record<string, string> = {
    "story-facts-11-1-4": lines(storyFacts("news-01", ["first"]), "{\"version\": \"2000-01-01\"}", storyFacts("news-02")),
    "story-facts-11-1-6": lines(storyFacts("news-01", ["second"])),
  };
  const listings: string[] = [];
  const run: GhRun = async args => {
    const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
    if (args[1] === "repos/o/r/actions/workflows/digest.yml/runs") {
      listings.push(args[args.indexOf("-f") + 3]!);
      return ok([{ id: 11, repository: "o/r" }, { id: 12, repository: "fork/r" }]);
    }
    if (args[1] === "repos/o/r/actions/runs/11/artifacts?per_page=100&page=1") {
      return ok({ total: 7, artifacts: [artifact(1), artifact(2, undefined, true), artifact(3, "placement-decisions")] });
    }
    if (args[1] === "repos/o/r/actions/runs/11/artifacts?per_page=100&page=2") {
      return ok({ total: 7, artifacts: [artifact(4), artifact(5), artifact(6), artifact(7, "story-facts-../x")] });
    }
    if (args[0] === "run") {
      const text = downloads[args[args.indexOf("--name") + 1]!];
      if (text === undefined) return { code: 1, stdout: "", stderr: "no artifact matches" };
      const directory = args[args.indexOf("--dir") + 1]!;
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "story-facts.jsonl"), text);
      return { code: 0, stdout: "", stderr: "" };
    }
    return { code: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" };
  };

  const gathered = await gatherStoryFacts({
    run, repository: "o/r", settings: await loadTopicFactSettings(repository), directory: scratch, consumed: [1],
    publishedAt: "2026-12-24T08:00:00.000Z", now: NOW,
  });

  expect(listings).toEqual(["created=>=2026-12-23T08:00:00Z"]);
  expect([...gathered.stories.keys()].sort()).toEqual(["news-01", "news-02"]);
  expect(gathered.stories.get("news-01")!.who).toEqual(["second"]);
  expect(Object.fromEntries(gathered.artifacts)).toEqual({ 4: ["news-01", "news-02"], 6: ["news-01"] });
  expect(gathered.listed).toEqual([1, 4, 5, 6]);
  // The workflow that did not answer keeps every consumed artifact.
  expect([gathered.complete, gathered.rejected, gathered.failed]).toEqual([false, 1, 1]);
});

test("a snapshot records the artifacts whose stories it holds and forgets those no longer listed", () => {
  const gathered = {
    stories: new Map(), artifacts: new Map([[4, ["news-01"]], [6, ["news-09"]], [8, []]]), listed: [1, 4, 6, 8],
    complete: true, rejected: 0, failed: 0,
  };
  expect(listConsumedFacts([1, 2], gathered, ["news-01"])).toEqual([1, 4, 8]);
  expect(listConsumedFacts([1, 2], { ...gathered, complete: false }, [])).toEqual([1, 2, 8]);
});
