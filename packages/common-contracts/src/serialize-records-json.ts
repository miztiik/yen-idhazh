/** How are named record lists written as stable, ASCII JSON? */
const rawJson = JSON as typeof JSON & { isRawJSON(value: unknown): boolean };

function sortJson(value: unknown): unknown {
  if (rawJson.isRawJSON(value)) return value;
  if (Array.isArray(value)) return value.map(sortJson);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, child]) => [key, sortJson(child)]),
  );
}

function asciiJson(value: unknown): string {
  return JSON.stringify(sortJson(value), null, 2)
    .replace(/[\u007f-\uffff]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function compactJson(value: unknown): string {
  const quote = (entry: string) => JSON.stringify(entry)
    .replace(/[\u007f-\uffff]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  function compact(entry: unknown): string {
    if (rawJson.isRawJSON(entry)) return JSON.stringify(entry);
    if (Array.isArray(entry)) return `[${entry.map(compact).join(",")}]`;
    if (typeof entry === "string") return quote(entry);
    if (typeof entry !== "object" || entry === null) return JSON.stringify(entry);
    return `{${Object.entries(entry)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, child]) => `${quote(key)}: ${compact(child)}`)
      .join(",")}}`;
  }
  return compact(sortJson(value));
}

export function serializeRecordsJson(value: unknown, recordLists: ReadonlySet<string>): string {
  function render(entry: unknown, indent: number, key?: string): string {
    if (rawJson.isRawJSON(entry)) return JSON.stringify(entry);
    if (Array.isArray(entry)) {
      if (entry.length === 0) return "[]";
      const records = key !== undefined && recordLists.has(key)
        && entry.every(item => typeof item === "object" && item !== null && !Array.isArray(item));
      const pad = " ".repeat(indent + 2);
      return `[\n${entry.map(item => `${pad}${records ? compactJson(item) : render(item, indent + 2)}`).join(",\n")}\n${" ".repeat(indent)}]`;
    }
    if (typeof entry !== "object" || entry === null) return asciiJson(entry);
    const pairs = Object.entries(entry).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    if (pairs.length === 0) return "{}";
    const pad = " ".repeat(indent + 2);
    return `{\n${pairs.map(([name, child]) => `${pad}${asciiJson(name)}: ${render(child, indent + 2, name)}`).join(",\n")}\n${" ".repeat(indent)}}`;
  }
  return `${render(value, 0)}\n`;
}
