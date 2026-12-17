/** How are Unicode code-point offsets validated and sliced identically to Python strings? */

export function isWellFormedUtf8(value: string): boolean {
  return value.isWellFormed();
}

export function isNonblankUtf8(value: string): boolean {
  return value.trim().length > 0 && isWellFormedUtf8(value);
}

export function toCodepoints(value: string): string[] {
  return Array.from(value);
}

export function codepointLength(value: string): number {
  return Array.from(value).length;
}

export function sliceCodepoints(
  value: string | readonly string[],
  start: number,
  end: number,
): string {
  const points = typeof value === "string" ? Array.from(value) : value;
  return points.slice(start, end).join("");
}
