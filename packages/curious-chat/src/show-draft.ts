/** What may a reader see of a draft that is still being written, so not yet checked? */
import { splitAnswer } from "./check-answer";
import { namesAddress } from "./find-address";

/**
 * Complete words only, without citation marks. A sentence naming a web address never shows, so a link
 * a story plants cannot reach the reader even in passing.
 */
export function showDraft(draft: string): string {
  const written = draft.replace(/\S*$/u, "").replace(/\[[^\]]*$/u, "");
  return splitAnswer(written).map(sentence => sentence.text).filter(text => !namesAddress(text)).join(" ");
}
