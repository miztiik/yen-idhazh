/** Serialize worker handoffs with sorted keys and ASCII-safe JSON text. */

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, member]) => [key, sortedKeys(member)]),
  );
}

function escapeNonAscii(value: string): string {
  let escaped = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (codePoint <= 0x7e) {
      escaped += character;
    } else if (codePoint <= 0xffff) {
      escaped += `\\u${codePoint.toString(16).padStart(4, "0")}`;
    } else {
      const scalar = codePoint - 0x10000;
      escaped += `\\u${(0xd800 + (scalar >> 10)).toString(16)}\\u${(0xdc00 + (scalar & 0x3ff)).toString(16)}`;
    }
  }
  return escaped;
}

export function serializeDigestWorkerJson(value: unknown): string {
  return `${escapeNonAscii(JSON.stringify(sortedKeys(value), null, 2))}\n`;
}
