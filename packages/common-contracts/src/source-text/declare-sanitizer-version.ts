/** Which version name does the source-text cleaner stamp on the text it produced? */
// The family of the cleaner's identity string. deriveSanitizerIdentity() appends a hash of the implementation files, so an edit moves the identity without a bump here.
export const SANITIZER_VERSION = "idhazh-sanitizer-4" as const;
