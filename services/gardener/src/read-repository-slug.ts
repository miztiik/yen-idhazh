/** Which `account/name` does the run's environment name, checked as an identity before it enters an API address? */
import { TaskInputError } from "./declare-task-errors";

// An account and a name, and nothing that could steer an address anywhere else.
const REPOSITORY = /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;

// The variable Actions sets to `account/name` for every run.
const REPOSITORY_VARIABLE = "GITHUB_REPOSITORY";

/** The slug, or a refusal that says the rule and never quotes the text. A segment of `.` or `..` would climb out of the repository's address. */
export function checkRepositorySlug(slug: string): string {
  if (!REPOSITORY.test(slug) || slug.split("/").some(segment => segment === "." || segment === "..")) {
    throw new TaskInputError("a repository is named account/name. It is interpolated into an API address, so it is checked as an identity rather than trusted");
  }
  return slug;
}

/** The repository the run belongs to, as Actions names it, or a refusal that names the variable to set. */
export function readRepository(env: Readonly<Record<string, string | undefined>>): string {
  const repository = env[REPOSITORY_VARIABLE] ?? "";
  if (repository === "") {
    throw new TaskInputError(
      `${REPOSITORY_VARIABLE} is not set, so no repository is named. Actions sets it for every run; a person running a task by hand exports it as account/name`,
    );
  }
  return checkRepositorySlug(repository);
}
