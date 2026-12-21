/** Which two marker lines fence source text for a model, and which pattern removes them from source text? */
export const UNTRUSTED_OPEN = "<<<UNTRUSTED_SOURCE_TEXT>>>" as const;
export const UNTRUSTED_CLOSE = "<<<END_UNTRUSTED_SOURCE_TEXT>>>" as const;

const escapeLiteral = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A case-insensitive match in some engines reads U+017F (long s) as an S and the JavaScript flag does not, so every S also matches it:
// a stranger must not close the fence by writing the marker that way.
const widenLongS = (source: string) => source.replace(/s/gi, "[S\\u017f]");

export const UNTRUSTED_MARKER_PATTERN = new RegExp(
  [UNTRUSTED_OPEN, UNTRUSTED_CLOSE].map(marker => widenLongS(escapeLiteral(marker))).join("|"),
  "gi",
);
