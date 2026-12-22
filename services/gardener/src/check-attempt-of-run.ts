/** Is an attempt one the workflow run can have made? */

/**
 * A runner that uploaded evidence ran in an attempt of this run, so its attempt is a whole number from 1 up to the
 * attempt this job is in. A larger one would name evidence no earlier attempt of this run could have produced.
 */
export function isAttemptOfRun(attempt: number, runAttempt: number): boolean {
  return Number.isInteger(attempt) && attempt >= 1 && attempt <= runAttempt;
}
