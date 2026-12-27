/** How are native spaCy entity mentions grouped and sorted for display? */
import { sliceCodepoints, toCodepoints } from "./codepoints";
import {
  readInteger,
  readList,
  readObject,
  readText,
  renderCell,
  renderTable,
} from "./render-tables";

export interface EntityGroup {
  readonly text: string;
  readonly kind: string;
  readonly occurrences: readonly Record<string, unknown>[];
  readonly order: number;
}

export function readSpan(
  value: unknown,
  source: string,
  options?: { label?: boolean },
): Record<string, unknown> {
  const label = options?.label ?? false;
  const keys = new Set(["text", "start_char", "end_char", "sentence_index"]);
  if (label) keys.add("label");
  const span = readObject(value, keys);
  const text = readText(span.text);
  const start = readInteger(span.start_char);
  const end = readInteger(span.end_char);
  readInteger(span.sentence_index);
  const sourcePoints = toCodepoints(source);
  if (
    text.length === 0
    || start >= end
    || end > sourcePoints.length
    || sliceCodepoints(sourcePoints, start, end) !== text
  ) {
    throw new Error("Evidence span does not match the source");
  }
  if (label) {
    readText(span.label, { nonblank: true });
  }
  return span;
}

export function renderOffset(span: Record<string, unknown>): string {
  return `[${String(span.start_char)}, ${String(span.end_char)})`;
}

export function renderEvidence(span: Record<string, unknown>): string {
  return `${renderCell(span.text)} (${renderOffset(span)}, sentence ${String(span.sentence_index)})`;
}

function positionTuple(span: Record<string, unknown>): [number, number] {
  return [readInteger(span.start_char), readInteger(span.end_char)];
}

function comparePositions(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const [aStart, aEnd] = positionTuple(a);
  const [bStart, bEnd] = positionTuple(b);
  return aStart !== bStart ? aStart - bStart : aEnd - bEnd;
}

export function projectSpacyGroups(items: unknown, source: string): EntityGroup[] {
  return readList(items).map((value, index) => {
    const item = readObject(value, new Set(["text", "type", "occurrences"]));
    const text = readText(item.text, { nonblank: true });
    const kind = readText(item.type, { nonblank: true });
    const occurrences = readList(item.occurrences).map(span => readSpan(span, source));
    if (occurrences.length === 0 || occurrences[0]?.text !== text) {
      throw new Error("Grouped evidence must retain its first source spelling");
    }
    return {
      text,
      kind,
      occurrences: [...occurrences].sort(comparePositions),
      order: index + 1,
    };
  });
}

function tableLetter(prefix: string, index: number): string {
  let current = index;
  let suffix = "";
  while (true) {
    const remainder = current % 26;
    current = Math.floor(current / 26);
    suffix = String.fromCharCode(65 + remainder) + suffix;
    if (current === 0) {
      return prefix + suffix;
    }
    current -= 1;
  }
}

export function renderEntityTables(
  groups: readonly EntityGroup[],
  types: readonly string[] | null,
  options: {
    prefix: string;
    state?: string | null;
  },
): string {
  const { prefix } = options;
  const state = options.state ?? null;
  if (state !== null && groups.length > 0) {
    throw new Error("Unavailable entity tables cannot contain successful groups");
  }
  let resolvedTypes: readonly string[];
  if (types === null) {
    resolvedTypes = [...new Set(groups.map(group => group.kind))];
  } else {
    if (groups.some(group => !types.includes(group.kind))) {
      throw new Error("Returned entity type is absent from the saved selection");
    }
    resolvedTypes = types;
  }
  if (resolvedTypes.length === 0) {
    return renderTable(prefix, "Named entities", [], [], "", {
      empty: state ?? "No entity types were recorded in the saved configuration/request.",
    });
  }
  const titles: Record<string, string> = {
    organization: "Organizations",
    location: "Locations",
    person: "People",
  };
  const sections = resolvedTypes.map((kind, index) => {
    const selected = groups
      .filter(group => group.kind === kind)
      .sort((left, right) => {
        if (right.occurrences.length !== left.occurrences.length) {
          return right.occurrences.length - left.occurrences.length;
        }
        const leftStarts = left.occurrences
          .filter(span => Object.hasOwn(span, "start_char"))
          .map(span => readInteger(span.start_char));
        const rightStarts = right.occurrences
          .filter(span => Object.hasOwn(span, "start_char"))
          .map(span => readInteger(span.start_char));
        const leftMin = leftStarts.length > 0 ? Math.min(...leftStarts) : Number.POSITIVE_INFINITY;
        const rightMin = rightStarts.length > 0
          ? Math.min(...rightStarts)
          : Number.POSITIVE_INFINITY;
        if (leftMin !== rightMin) {
          return leftMin - rightMin;
        }
        return left.order - right.order;
      });
    const rows = selected.map(group => {
      const positions = group.occurrences.map(span => renderEvidence(span));
      const row = [renderCell(group.text), String(group.occurrences.length)];
      row.push(positions.join("<br>"));
      return row;
    });
    const columns = [
      "Original entity text",
      "Returned occurrence count",
      "Source positions",
    ];
    return renderTable(
      tableLetter(prefix, index),
      titles[kind] ?? kind,
      columns,
      rows,
      "",
      {
        empty: state ?? "No results were returned for this requested type.",
        rowIds: selected.map(group => group.order),
      },
    );
  });
  return sections.join("\n\n");
}
