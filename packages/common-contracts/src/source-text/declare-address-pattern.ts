/** Which runs of characters does the cleaner treat as an address? */
// A web address, a www address or a data address, up to the next space, control character, angle bracket or quote. The
// cleaner replaces the whole run, so nothing an address holds reaches a model as words. The cleaner has already turned
// every control character into a space before it looks for an address, so ending a run at one changes nothing there.
export const ADDRESS_PATTERN = /(?<![\p{L}\p{N}_])(?:https?:\/\/|www\.|data:)[^\s\x00-\x1f\x7f-\x9f<>"']+/giu;
