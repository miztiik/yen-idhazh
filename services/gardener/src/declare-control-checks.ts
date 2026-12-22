/** Which closed words name the check that refused a set of control evidence, and which runner's evidence did it refuse? */
import { z } from "zod";
import { CONTROL_JOBS } from "./name-control-evidence";

// Each word is a refusal the Python verifier said as a sentence, with the sentence removed: the word and the runner it
// names say which check refused, and no text of a file, a receipt or git goes with them. The reader of one receipt says
// five of them (`read-control-evidence.ts`); the rest are checks on the whole set, or on what the job stages.
export const CHECK_REFUSED_IDS = [
  // The checkout is not at the commit the workflow ran on, so the evidence is not named by the revision this job runs at.
  "not-on-revision",
  // A runner is named with an attempt its workflow run cannot have made: 0, or more than this run's own attempt.
  "attempt-outside-run",
  // The download holds one artifact in two layouts, or a layout of one artifact that is mixed with another's.
  "layout-mixed",
  // A runner was named as having uploaded evidence and none of it is in the download.
  "evidence-absent",
  // A receipt is not the one its name and writer make: it is invalid, names another writer, or does not name exactly one file.
  "receipt-invalid",
  // A receipt names a file outside the raw day of its ledger, or one that is not the file its identity makes.
  "outside-admitted-day",
  // A file's bytes are not the ones its receipt hashed.
  "bytes-changed",
  // A file is not the whole native file its identity makes: its footer, its identity, its one row or its writer differ.
  "file-invalid",
  // A task reading links to no opening this run verified, or an opening links to none.
  "host-link",
  // Two readings of the set would land at one path.
  "duplicate-path",
  // A file to stage meets other bytes already staged at its path.
  "local-bytes-differ",
  // The job's own preparation did not complete, so it is not evidence that may land.
  "preparation-not-completed",
] as const;
export const CheckRefusedIdSchema = z.enum(CHECK_REFUSED_IDS);
export type CheckRefusedId = z.infer<typeof CheckRefusedIdSchema>;

export const ControlCheckSchema = z.strictObject({
  id: CheckRefusedIdSchema.describe("The check that refused the evidence."),
  job: z.enum(CONTROL_JOBS).nullable().describe("The runner whose evidence the check refused, and null when the check is not about one runner's evidence."),
});
export type ControlCheck = z.infer<typeof ControlCheckSchema>;
