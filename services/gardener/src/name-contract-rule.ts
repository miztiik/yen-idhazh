/** Which closed rule names the first issue a contract found, using only the keys the contract declares? */
import type { z } from "zod";
import type { ContractRule } from "./declare-gardener-refusals";

// Only the parts of a validator's definition this walk reads. A validator is read by its `type` word and never by
// its class, so a contract built by another copy of the library reads the same.
type Node = { readonly _zod: { readonly def: Definition } };
type Definition = {
  readonly type: string;
  readonly shape?: Readonly<Record<string, Node>>;
  readonly element?: Node;
  readonly valueType?: Node;
  readonly options?: readonly Node[];
  readonly innerType?: Node;
  readonly in?: Node;
  readonly items?: readonly Node[];
  readonly getter?: () => Node;
};

// A contract nests a handful of wrappers. The bound only stops a recursive contract from being walked for ever.
const MOST_WRAPPERS = 16;

// The validators a value passes through before the one that reads its shape: optional, nullable and defaulted
// values, a pipe's input and every member of a union.
function peel(node: Node, depth = 0): readonly Node[] {
  if (depth > MOST_WRAPPERS) return [];
  const { type, innerType, in: input, getter, options } = node._zod.def;
  switch (type) {
    case "optional": case "nullable": case "default": case "prefault": case "nonoptional": case "readonly": case "catch":
      return innerType === undefined ? [] : peel(innerType, depth + 1);
    case "pipe":
      return input === undefined ? [] : peel(input, depth + 1);
    case "lazy":
      return getter === undefined ? [] : peel(getter(), depth + 1);
    case "union":
      return (options ?? []).flatMap(option => peel(option, depth + 1));
    default:
      return [node];
  }
}

// One step of the issue's path. A key is shown only when an object the contract declares has it; the key of a record
// is the file's own and is shown as `*`, whatever it is spelt like. The position of a list item is not shown at all.
function stepInto(nodes: readonly Node[], segment: PropertyKey): { shown: string | null; next: readonly Node[] } {
  let declared = false;
  const next: Node[] = [];
  for (const node of nodes) {
    const { type, shape, element, valueType, items } = node._zod.def;
    if (typeof segment === "number") {
      const member = type === "array" ? element : type === "tuple" ? items?.[segment] : undefined;
      if (member !== undefined) next.push(...peel(member));
    } else if (type === "object" && typeof segment === "string" && shape !== undefined && Object.hasOwn(shape, segment)) {
      declared = true;
      const member = shape[segment];
      if (member !== undefined) next.push(...peel(member));
    } else if (type === "record" && valueType !== undefined) {
      next.push(...peel(valueType));
    }
  }
  if (typeof segment === "number") return { shown: null, next };
  return { shown: declared && typeof segment === "string" ? segment : "*", next };
}

/**
 * `<issue code>@<key path>` for the first issue `error` holds, found by validating against `schema`. The issue's own
 * message is never read: a built-in message can quote the value it refused, and a contract's can quote a path.
 */
export function nameContractRule(schema: Node, error: z.ZodError): ContractRule {
  const issue = error.issues[0];
  if (issue === undefined) throw new TypeError("A failed validation holds at least one issue");
  const keys: string[] = [];
  let nodes = peel(schema);
  for (const segment of issue.path) {
    const step = stepInto(nodes, segment);
    if (step.shown !== null) keys.push(step.shown);
    nodes = step.next;
  }
  return `${issue.code}@${keys.join(".")}`;
}
