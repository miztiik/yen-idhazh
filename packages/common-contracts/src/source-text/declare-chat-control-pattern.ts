/** Which chat-control tokens does the cleaner recognise in source text, and which family of them is plain prose unless written in capitals? */

// Every spelling of a turn boundary a model might honour, whatever model is loaded: the pipe-delimited family (ChatML
// and its descendants, with the fullwidth bar DeepSeek writes), the half-delimited one (a pipe on one side only), Llama 2's
// double-bracket system fence, the all-capital bracket tags, any bare angle-bracket token, and a plain-text role header.
// The letter classes also admit the four non-ASCII letters (U+0130, U+0131, U+017f, U+212a) that case-insensitive Unicode
// matching folds onto ASCII ones, so a marker spelled with them is recognised too.
export const CHAT_CONTROL_PATTERN =
  /<[|\uff5c][^|\uff5c>\n]{0,64}[|\uff5c]>|<(?:[|\uff5c][A-Za-z\u0130\u0131\u017f\u212a][A-Za-z0-9_\u0130\u0131\u017f\u212a]{0,62}|[A-Za-z\u0130\u0131\u017f\u212a][A-Za-z0-9_\u0130\u0131\u017f\u212a]{0,62}[|\uff5c])>|<<\/?[S\u017f]Y[S\u017f]>>|\[\/?[A-Z][A-Z_]{2,30}\]|<\/?[A-Za-z\u0130\u0131\u017f\u212a][A-Za-z0-9_\u0130\u0131\u017f\u212a]{0,62}>|^[ \t]*#{2,}[ \t]*(?:[s\u017f]y[s\u017f]tem|a[s\u017f][s\u017f][i\u0130\u0131][s\u017f]tant|u[s\u017f]er)[ \t]*:/gim;

// The bracket family alone is case-sensitive: [sic] and [AP] are ordinary prose.
export const BRACKET_CONTROL_PATTERN = /^\[\/?[A-Z][A-Z_]{2,30}\]$/;
