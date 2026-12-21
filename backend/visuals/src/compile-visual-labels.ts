/** How does a chart retain the source of each displayed label? */
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import type { DisplayedValue } from "./declare-derived-value";
import type { VisualElement } from "./declare-visual-elements";
import type { VisualRole } from "./declare-visual-plan";

export class VisualCompileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VisualCompileError";
  }
}

export interface VisualLabels {
  elements: ReadonlyMap<string, VisualElement>;
  display: Readonly<Record<string, string>>;
}

function sourceElement(id: string, labels: VisualLabels): VisualElement {
  const element = labels.elements.get(id);
  if (!element) throw new VisualCompileError("a label does not identify a source element");
  return element;
}

export function visualMarkText(
  value: DisplayedValue, labels: VisualLabels, maxLength: number | null,
): string {
  if (value.model_text != null) {
    if (sanitizeText(value.model_text) !== value.model_text) {
      throw new VisualCompileError("a model label must be plain text");
    }
    return value.model_text;
  }
  if (value.element_id === null) {
    throw new VisualCompileError("a label has to be an element the article wrote");
  }
  const source = sourceElement(value.element_id, labels);
  const text = labels.display[value.element_id] ?? source.span_excerpt;
  if (!text.trim()) return "";
  if (maxLength === null) return text;
  if (maxLength < 4) {
    throw new VisualCompileError("max_characters must leave room for one source character and `...`");
  }
  const characters = Array.from(text);
  return characters.length <= maxLength
    ? text
    : `${characters.slice(0, maxLength - 3).join("")}...`;
}

export function visualTimeValue(value: DisplayedValue, labels: VisualLabels): string {
  if (value.element_id === null) {
    throw new VisualCompileError("a time label has to be a source date element");
  }
  const element = sourceElement(value.element_id, labels);
  if (element.kind !== "date" || element.value === null) {
    throw new VisualCompileError("a time label has no canonical date or year");
  }
  return element.value;
}

export function refuseVisualLabelCollisions(
  channels: Readonly<Record<VisualRole, readonly DisplayedValue[]>>,
  valueRoles: ReadonlySet<VisualRole>,
  labels: VisualLabels,
  maxLength: number | null,
): void {
  if (maxLength === null) return;
  for (const [role, values] of Object.entries(channels) as [VisualRole, readonly DisplayedValue[]][]) {
    if (valueRoles.has(role)) continue;
    const sources = new Map<string, Set<string>>();
    for (const value of values) {
      if (value.element_id === null) continue;
      const source = sourceElement(value.element_id, labels).span_excerpt;
      const label = visualMarkText(value, labels, maxLength);
      const distinct = sources.get(label) ?? new Set<string>();
      distinct.add(source);
      sources.set(label, distinct);
    }
    if ([...sources.values()].some(distinct => distinct.size > 1)) {
      throw new VisualCompileError(`different source labels in ${role} become identical after shortening`);
    }
  }
}
