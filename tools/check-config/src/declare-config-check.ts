/** What is one config check, and how does it refuse a file it holds? */
import type { z } from "zod";
import type { ConfigTree } from "./read-config-tree";

export interface ConfigCheck {
  /** What a refusal is filed under. */
  readonly name: string;
  /** The files under config/ this check holds to a contract. */
  readonly files: (tree: ConfigTree) => readonly string[] | Promise<readonly string[]>;
  readonly run: (tree: ConfigTree) => Promise<void>;
}

export class ConfigRefusal extends Error {
  constructor(readonly file: string, readonly reason: string) {
    super(`config/${file}: ${reason}`);
    this.name = "ConfigRefusal";
  }
}

export function refuse(file: string, reason: string): never {
  throw new ConfigRefusal(file, reason);
}

export function requireThat(condition: boolean, file: string, reason: string): void {
  if (!condition) refuse(file, reason);
}

export function holdValue<Output>(file: string, schema: z.ZodType<Output>, value: unknown): Output {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  return refuse(file, parsed.error.issues.slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`).join("; "));
}

export async function hold<Output>(tree: ConfigTree, file: string, schema: z.ZodType<Output>): Promise<Output> {
  return holdValue(file, schema, await tree.json(file));
}
