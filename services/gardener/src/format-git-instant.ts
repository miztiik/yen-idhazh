/** How does git spell an instant: the raw date it is given for a commit, and the strict ISO date it prints for one? */

// What `git log --format=%aI` prints: the author date with its own UTC offset, never `Z`.
export const GIT_ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Git's raw date: whole UTC seconds since the epoch and the offset `+0000`. A commit made by the rewrite is
 * dated by the clock it was given and always in UTC, so the machine's time zone never reaches a commit.
 */
export function formatGitInstant(nowMs: number): string {
  if (!Number.isFinite(nowMs)) throw new RangeError("the clock gave a time that is not a number");
  return `${Math.floor(nowMs / 1000)} +0000`;
}
