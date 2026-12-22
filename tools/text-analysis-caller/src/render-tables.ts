/** How are untrusted native JSON values validated and escaped into addressable Markdown tables? */
import { isWellFormedUtf8 } from "./codepoints";

const ASCII_PUNCTUATION = new Set(Array.from("!\"$%()*+,-./:=?@[\\]^_`{|}~"));

export function readObject(
  value: unknown,
  keys?: ReadonlySet<string>,
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected a JSON object");
  }
  const obj = value as Record<string, unknown>;
  if (keys !== undefined) {
    const actualKeys = Object.keys(obj);
    if (actualKeys.length !== keys.size || actualKeys.some(key => !keys.has(key))) {
      throw new Error(`Expected an object with fields ${JSON.stringify([...keys].sort())}`);
    }
  }
  return obj;
}

export function readList(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("Expected a JSON array");
  }
  return value;
}

export function readText(value: unknown, options?: { nonblank?: boolean }): string {
  const nonblank = options?.nonblank ?? false;
  if (typeof value !== "string" || (nonblank && value.trim().length === 0)) {
    throw new Error("Expected text" + (nonblank ? " that is not blank" : ""));
  }
  if (!isWellFormedUtf8(value)) {
    throw new Error("Expected valid UTF-8 text");
  }
  return value;
}

export function readInteger(value: unknown): number {
  if (
    typeof value !== "number"
    || !Number.isInteger(value)
    || Object.is(value, -0)
    || value < 0
  ) {
    throw new Error("Expected a nonnegative integer");
  }
  return value;
}

export function readScore(value: unknown, options?: { confidence?: boolean }): number {
  const confidence = options?.confidence ?? false;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Expected a finite nonnegative score");
  }
  if (confidence && value > 1) {
    throw new Error("Expected a score between zero and one");
  }
  return value;
}

export function formatPythonJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("Out of range float values are not JSON compliant");
    }
    return Object.is(value, -0) ? "-0.0" : String(value);
  }
  if (typeof value === "string") {
    if (!isWellFormedUtf8(value)) {
      throw new Error("Invalid UTF-8 string");
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => formatPythonJson(item)).join(", ")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, item]) => `${JSON.stringify(key)}: ${formatPythonJson(item)}`,
    );
    return `{${entries.join(", ")}}`;
  }
  throw new TypeError("Unsupported JSON value");
}

export function escapeText(value: string): string {
  let htmlEscaped = "";
  for (const char of value) {
    if (char === "&") htmlEscaped += "&amp;";
    else if (char === "<") htmlEscaped += "&lt;";
    else if (char === ">") htmlEscaped += "&gt;";
    else if (char === "\"") htmlEscaped += "&quot;";
    else if (char === "'") htmlEscaped += "&#x27;";
    else htmlEscaped += char;
  }
  let escaped = "";
  for (const char of htmlEscaped) {
    if (ASCII_PUNCTUATION.has(char)) {
      escaped += `&#${char.charCodeAt(0)};`;
    } else {
      escaped += char;
    }
  }
  return escaped;
}

export function renderCell(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Object.is(value, -0) ? "-0.0" : String(value);
  return escapeText(readText(value))
    .replaceAll("\r\n", "<br>")
    .replaceAll("\n", "<br>")
    .replaceAll("\r", "<br>");
}

export function renderError(
  value: unknown,
  options?: { feature?: string | null; spacy?: boolean },
): string {
  const spacy = options?.spacy ?? false;
  const feature = options?.feature ?? null;
  const keys = new Set(["code", "message", "retryable", ...(spacy ? ["feature"] : [])]);
  const error = readObject(value, keys);
  const code = readText(error.code, { nonblank: true });
  const message = readText(error.message);
  if (typeof error.retryable !== "boolean") {
    throw new Error("Expected a boolean retryable field");
  }
  if (spacy && error.feature !== feature) {
    throw new Error("Error feature does not match its outcome");
  }
  if (feature !== null && code !== "FEATURE_FAILED" && code !== "FEATURE_UNAVAILABLE") {
    throw new Error("Invalid feature error code");
  }
  return `${renderCell(code)}: ${renderCell(message)}`;
}

export function renderTable(
  letter: string,
  title: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  note = "",
  options?: {
    empty?: string;
    rowIds?: readonly number[];
    expanded?: boolean;
  },
): string {
  const empty = options?.empty ?? "No results were returned.";
  const rowIds = options?.rowIds;
  const expanded = options?.expanded ?? false;
  if (rowIds !== undefined && rowIds.length !== rows.length) {
    throw new Error("Every table row must have one identifier");
  }
  const opening = expanded ? "<details open>" : "<details>";
  const lines: string[] = [`${opening}<summary>${renderCell(title)}</summary>`, ""];
  if (note.length > 0) {
    lines.push(note, "");
  }
  if (rows.length > 0) {
    lines.push(
      `Table ${letter}`,
      "",
      `| Id | ${columns.join(" | ")} |`,
      `| --- | ${columns.map(() => "---").join(" | ")} |`,
    );
    rows.forEach((row, index) => {
      const number = rowIds !== undefined ? rowIds[index]! : index + 1;
      lines.push(`| ${letter}${number} | ${row.join(" | ")} |`);
    });
  } else {
    lines.push(empty);
  }
  lines.push("", "</details>");
  return lines.join("\n");
}
