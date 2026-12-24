/** How is model output made safe to show as one line of plain text? */
export function cleanLine(value: string): string {
  return value
    .replace(/\b(?:https?:\/\/|www\.)\S+/giu, "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** A field the reply schema cut at its cap ends at the last whole sentence, or else at a whole word. */
export function completeLine(value: string, cap: number): string {
  if (value.length < cap) return cleanLine(value);
  const sentenceEnd = Math.max(...[". ", "! ", "? "].map(mark => value.lastIndexOf(mark)));
  if (sentenceEnd >= cap / 2) return cleanLine(value.slice(0, sentenceEnd + 1));
  return `${cleanLine(value.slice(0, value.lastIndexOf(" ")))}...`;
}
