/** How is model output made safe to show as one line of plain text? */
export function cleanLine(value: string): string {
  return value
    .replace(/\bhttps?:\/\/\S+/giu, "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}
