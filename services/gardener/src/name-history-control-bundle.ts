/** Where does the history job keep the control evidence its two roles share? */

// Relative to the code root, never to the data root, whose tree the rewrite replaces. The check keeps the opening here
// and the rewrite reads it back, and the workflow uploads the folder: a place in the repository's layout, not a knob.
export const HISTORY_CONTROL_BUNDLE = "backend/var/gardener/history/control";
