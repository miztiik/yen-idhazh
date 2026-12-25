/** How does one in-process call to the delivery package run with git's lazy fetching off, and with the setting put back after it? */

// Git's own switch that stops a partial clone downloading an object it lacks, so a step that would have downloaded one
// fails instead of paying for it quietly. Named in run-git.ts for the commands this package runs.
const NO_LAZY_FETCH = "GIT_NO_LAZY_FETCH";

/**
 * Run `work` with the switch set. data-delivery builds the environment of every git command it starts from this process's
 * own and has no parameter for it, so the switch is set for the length of the call, whether it returns or throws, and put
 * back after it.
 */
export async function runWithoutLazyFetch<T>(work: () => Promise<T>): Promise<T> {
  const before = process.env[NO_LAZY_FETCH];
  process.env[NO_LAZY_FETCH] = "1";
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env[NO_LAZY_FETCH];
    else process.env[NO_LAZY_FETCH] = before;
  }
}
