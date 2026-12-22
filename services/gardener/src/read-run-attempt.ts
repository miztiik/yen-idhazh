/** Which attempt of a workflow run does a variable's text name? */
import { z } from "zod";

// The runner spells an attempt as a plain positive whole number, and nothing else is read as one.
export const AttemptTextSchema = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.int().positive());

/** This run's own attempt, from `GITHUB_RUN_ATTEMPT`. A local run sets none and is attempt 1. */
export function readRunAttempt(text: string | undefined): number {
  return AttemptTextSchema.parse(text ?? "1");
}
