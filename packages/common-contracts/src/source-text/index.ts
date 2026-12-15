/** Which source-text cleaning, fencing and address-check helpers do the planner, the canary runner and the similarity judge share? */
// The cleaner is named by deriveSanitizerIdentity() alone; the bare version label is not exported, so no caller can stamp it by accident.
export { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "./declare-untrusted-fence";
export * from "./sanitize-text";
export * from "./measure-concealed-text";
export * from "./find-visible-text";
export * from "./keep-invisible-characters";
export * from "./explain-surviving-turn-marker";
export * from "./fence-untrusted-text";
export * from "./find-leaked-address";
export * from "./derive-sanitizer-sha256";
export * from "./derive-sanitizer-identity";
