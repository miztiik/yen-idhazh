/** Does a first walk of each collection start on the day GitHub's own answers name, and never on a count of the whole collection? */
import { describe, expect, test } from "bun:test";
import { createGhCollectionApi } from "../src/create-github-collection-api";
import { TaskInputError } from "../src/declare-task-errors";
import { findFirstArtifactsMark, findFirstRunsMark } from "../src/find-first-collection-mark";
import { GithubPageRefused } from "../src/read-github-page";
import { addUtcDays, daysBetween } from "../src/name-utc-periods";
import { REPOSITORY, countThrough, repositoryCreated, serveGithub } from "./build-github-replies";

const CREATED = "2026-08-20";
const api = (github: ReturnType<typeof serveGithub>) => createGhCollectionApi({ run: github.run, repository: REPOSITORY });

// What GitHub counts for the runs created on or before each day, when the oldest run was made on `oldest`.
const countsWithOldest = (oldest: string | null) => (path: string): unknown => {
  const day = [...path.matchAll(/created=%3C%3D(\d{4}-\d{2}-\d{2})T23:59:59Z&per_page=1$/g)][0]?.[1];
  if (path === "") return repositoryCreated(`${CREATED}T10:00:00Z`);
  if (day === undefined) return undefined;
  return { total_count: oldest !== null && day >= oldest ? 43 : 0, workflow_runs: [] };
};

describe("the first mark of the artifacts", () => {
  test("is the day before the repository was created, because no artifact is older than that day", async () => {
    const github = serveGithub({ answers: { "": repositoryCreated(`${CREATED}T10:00:00Z`) } });

    expect(await findFirstArtifactsMark(api(github), "2026-09-05")).toBe("2026-08-19");
  });

  test("is the line itself when the line falls before the repository was made, so there is nothing to walk", async () => {
    const github = serveGithub({ answers: { "": repositoryCreated(`${CREATED}T10:00:00Z`) } });

    expect(await findFirstArtifactsMark(api(github), "2026-08-16")).toBe("2026-08-16");
    expect(github.read).toEqual([""]);
  });

  test("asks the repository and nothing else, and a line that is no day is refused before it asks", async () => {
    const github = serveGithub({ answers: { "": repositoryCreated() } });

    await expect(findFirstArtifactsMark(api(github), "soon")).rejects.toBeInstanceOf(TaskInputError);
    expect(github.read).toEqual([]);
  });
});

describe("the first mark of the runs", () => {
  test("is the line itself when it falls before the repository was made, and no page of runs is read", async () => {
    const github = serveGithub({ answer: countsWithOldest("2026-08-22") });

    expect(await findFirstRunsMark(api(github), "2026-07-06")).toBe("2026-07-06");
    expect(github.read).toEqual([""]);
  });

  test("halves the days from the repository's to the line, one count of the runs made on or before a day a step", async () => {
    // No run was made on or before 2026-08-21, and 43 on or before 2026-08-22.
    const github = serveGithub({ answer: countsWithOldest("2026-08-22") });

    expect(await findFirstRunsMark(api(github), "2026-08-22")).toBe("2026-08-21");
    expect(github.read).toEqual(["", countThrough("2026-08-21"), countThrough("2026-08-22")]);
  });

  test("is the line itself when no run was made on or before it", async () => {
    const github = serveGithub({ answer: countsWithOldest("2026-08-22") });

    expect(await findFirstRunsMark(api(github), "2026-08-21")).toBe("2026-08-21");
    expect(github.read).toEqual(["", countThrough("2026-08-21")]);
  });

  test("finds the day before the oldest run wherever that run was made, in about as many counts as halving takes", async () => {
    const line = "2026-10-19";
    const span = daysBetween(CREATED, line) + 1;
    for (let offset = 0; offset <= span; offset += 1) {
      const oldest = addUtcDays(CREATED, offset);
      const github = serveGithub({ answer: countsWithOldest(oldest) });

      const mark = await findFirstRunsMark(api(github), line);

      expect(mark, `the oldest run was made on ${oldest}`).toBe(oldest > line ? line : addUtcDays(oldest, -1));
      expect(github.read.length - 1, `counts asked when the oldest run was made on ${oldest}`).toBeLessThanOrEqual(Math.ceil(Math.log2(span + 1)) + 1);
    }
  });

  test("never asks for a count of the whole collection", async () => {
    const github = serveGithub({ answer: countsWithOldest("2026-09-10") });

    await findFirstRunsMark(api(github), "2026-10-01");

    expect(github.read.slice(1).every(path => path.startsWith("actions/runs?created=%3C%3D") && path.endsWith("T23:59:59Z&per_page=1"))).toBe(true);
  });
});

describe("an answer that is not the documented shape", () => {
  test("a repository without the day it was created is refused by a word", async () => {
    const github = serveGithub({ answers: { "": { id: 1 } } });

    const refused = await findFirstArtifactsMark(api(github), "2026-09-05").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(GithubPageRefused);
    expect((refused as GithubPageRefused).reason).toBe("date-invalid");
  });

  test("a count without its total is refused", async () => {
    const github = serveGithub({ answer: path => (path === "" ? repositoryCreated() : { workflow_runs: [] }) });

    const refused = await findFirstRunsMark(api(github), "2026-09-05").catch((error: unknown) => error);

    expect((refused as GithubPageRefused).reason).toBe("count-invalid");
  });
});
