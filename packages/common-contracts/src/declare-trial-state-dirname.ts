/** Which folder under `state/` do trial runs file under, apart from every production ledger? */

// The repository's layout rather than a knob: trial days are already filed under it, and the Python producer spells the
// same word, so another value would strand them.
export const TRIAL_STATE_DIRNAME = "pipeline-tests";
