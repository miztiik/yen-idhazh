/** Which runs of characters does the cleaner treat as an address? */
// A web address, a www address or a data address, up to the next space, angle bracket or quote. The cleaner replaces the
// whole run, so nothing an address holds reaches a model as words.
export const ADDRESS_PATTERN = /(?<![\p{L}\p{N}_])(?:https?:\/\/|www\.|data:)[^\s<>"']+/giu;
