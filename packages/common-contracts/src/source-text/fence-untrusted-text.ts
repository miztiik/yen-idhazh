/** How is source text cleaned and wrapped in the two marker lines so it cannot close the fence around it? */
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "./declare-untrusted-fence";
import { sanitizeText } from "./sanitize-text";

export function untrustedBlock(text: string): string {
  return `${UNTRUSTED_OPEN}\n${sanitizeText(text)}\n${UNTRUSTED_CLOSE}`;
}
