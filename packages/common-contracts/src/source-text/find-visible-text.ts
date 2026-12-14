/** Does a text hold a character a reader can see? */
import { INVISIBLE_CHARACTERS } from "./declare-invisible-characters";

const visible = new RegExp(`[^\\s${INVISIBLE_CHARACTERS}]`, "u");

export function holdsVisibleText(text: string): boolean {
  return visible.test(text);
}
