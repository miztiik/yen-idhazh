/** Which invisible characters does a text hold, with everything else set aside? */
import { INVISIBLE_CHARACTERS } from "./declare-invisible-characters";

const invisible = new RegExp(`[${INVISIBLE_CHARACTERS}]`, "gu");

export function keepInvisibleCharacters(text: string): string {
  return text.match(invisible)?.join("") ?? "";
}
