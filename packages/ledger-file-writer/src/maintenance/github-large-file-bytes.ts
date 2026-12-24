/** The size over which GitHub warns about a pushed file, which no ledger file may reach. */

/**
 * GitHub's number, not a knob: it warns about a file over this many bytes and refuses a push holding one over twice
 * as many, so a year file over it is refused and its month files are kept.
 */
export const GITHUB_LARGE_FILE_BYTES = 50 * 1024 * 1024;
