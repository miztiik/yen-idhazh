/** Which knobs does a contract declare that a committed file leaves to a default? */
import { z } from "zod";

type Node = {
  $ref?: string; $defs?: Record<string, Node>; properties?: Record<string, Node>;
  additionalProperties?: Node | boolean; items?: Node | Node[]; prefixItems?: Node[];
  anyOf?: Node[]; oneOf?: Node[]; type?: string | string[];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Dotted paths of the declared keys `value` does not name; `exempt` lists paths another spelling supplies. */
export function findUnnamedKnobs(schema: z.ZodType, value: unknown, exempt: ReadonlySet<string> = new Set()): string[] {
  const root = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Node;
  const resolve = (node: Node): Node => node.$ref ? resolve(root.$defs![node.$ref.split("/").at(-1)!]!) : node;
  const unnamed: string[] = [];
  const walk = (declared: Node, held: unknown, path: string): void => {
    const node = resolve(declared);
    const branches = node.anyOf ?? node.oneOf;
    if (branches) {
      const match = branches.map(resolve).find((branch) =>
        isObject(held) ? branch.type === "object" : Array.isArray(held) && branch.type === "array");
      if (match) walk(match, held, path);
      return;
    }
    if (isObject(held)) {
      for (const [key, child] of Object.entries(node.properties ?? {})) {
        const below = path ? `${path}.${key}` : key;
        if (Object.hasOwn(held, key)) walk(child, held[key], below);
        else if (!exempt.has(below)) unnamed.push(below);
      }
      if (isObject(node.additionalProperties)) {
        for (const [key, child] of Object.entries(held)) walk(node.additionalProperties as Node, child, `${path}.${key}`);
      }
      return;
    }
    if (Array.isArray(held)) {
      const fixed = node.prefixItems ?? (Array.isArray(node.items) ? node.items : null);
      held.forEach((entry, index) => {
        const child = fixed?.[index] ?? (Array.isArray(node.items) ? null : node.items);
        if (child) walk(child, entry, `${path}[${index}]`);
      });
    }
  };
  walk(root, value, "");
  return unnamed;
}
