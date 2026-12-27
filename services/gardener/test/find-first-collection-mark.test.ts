/** Does a first walk of the artifacts start on the day GitHub's own answer names, and never on a count of them? */
import { describe, expect, test } from "bun:test";
import { createGhCollectionApi } from "../src/create-github-collection-api";
import { TaskInputError } from "../src/declare-task-errors";
import { findFirstArtifactsMark } from "../src/find-first-collection-mark";
import { GithubPageRefused } from "../src/read-github-page";
import { REPOSITORY, repositoryCreated, serveGithub } from "./build-github-replies";

const CREATED = "2026-08-20";
const api = (github: ReturnType<typeof serveGithub>) => createGhCollectionApi({ run: github.run, repository: REPOSITORY });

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

describe("an answer that is not the documented shape", () => {
  test("a repository without the day it was created is refused by a word", async () => {
    const github = serveGithub({ answers: { "": { id: 1 } } });

    const refused = await findFirstArtifactsMark(api(github), "2026-09-05").catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(GithubPageRefused);
    expect((refused as GithubPageRefused).reason).toBe("date-invalid");
  });
});
