/** How is model output made safe to show as one line of plain text? */
import { splitSentences } from "./split-sentences";

export function cleanLine(value: string): string {
  return value
    .replace(/\b(?:https?:\/\/|www\.)\S+/giu, "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** A field the reply schema cut at its cap keeps its whole sentences, or else ends at a whole word. */
export function completeLine(value: string, cap: number): string {
  if (value.length < cap) return cleanLine(value);
  const whole = splitSentences(value).slice(0, -1).join(" ");
  if (whole.length >= cap / 2) return cleanLine(whole);
  return `${cleanLine(value.slice(0, value.lastIndexOf(" ")))}...`;
}
