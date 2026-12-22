/** What does one append of control evidence ask the delivery package to land, and under which authority? */
import { landCompletedMainBatch } from "@idhazh/data-delivery";
import type { GardenerLanding } from "./declare-gardener-landing";
import { nameRawScope } from "./name-control-evidence";
import type { ControlLedger } from "./name-control-evidence";
import type { LandingAuthority } from "./read-landing-authority";
import { runWithoutLazyFetch } from "./run-without-lazy-fetch";
import { translateDeliveryResult } from "./translate-delivery-result";

/** A file to land: the path it lands at, and the hash of the bytes staged for it. */
export type ControlLandingFile = { readonly path: string; readonly sha256: string };

// The only two ledgers an append may write. The permissions come from here and from the day of the run, never from a receipt.
const APPENDED_LEDGERS = ["host-fingerprint", "task-performance"] as const satisfies readonly ControlLedger[];

/**
 * Land exactly these staged files as one commit on main. Every file is an immutable add whose path has to be one
 * the delivery finds free on main, or holding these very bytes: a path already holding others is refused whole, and a
 * rerun of the same append finds its files already on main. The write permissions are the raw-day folders of the two
 * ledgers for `day`, the UTC day of the control run, and nothing may be deleted. The delivery does the fetch, the
 * private-index commit, the push and the retry, and the checkout's tree and index are not read or written. A result that
 * breaks the delivery's proof rule is a defect and is raised, not reported.
 */
export async function landControlEvidence(input: {
  /** The checkout the commit is built in, which has to be at `revision`. */
  root: string;
  /** The private folder the files were staged under, the delivery's source root. */
  stageRoot: string;
  revision: string;
  day: string;
  files: readonly ControlLandingFile[];
  authority: LandingAuthority;
}): Promise<GardenerLanding> {
  const { authority } = input;
  const result = await runWithoutLazyFetch(() => landCompletedMainBatch({
    authority: {
      write_permissions: APPENDED_LEDGERS.map(ledger => nameRawScope(ledger, input.day)),
      delete_permissions: [],
      committer: authority.committer,
      retry: authority.retry,
      task_key: authority.task_key,
      ...(authority.max_pushes === undefined ? {} : { max_pushes: authority.max_pushes }),
    },
    request: {
      source_tip: input.revision,
      message: `gardener control evidence: ${input.day}`,
      writes: input.files.map(({ path, sha256 }) => ({ path, sha256, immutable: true, baseline: null })),
      deletions: [],
    },
  }, { repository: input.root, sourceRoot: input.stageRoot }));
  return translateDeliveryResult(result);
}
