/** Read the checkout's configured identity for generated Git commits. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { z } from "zod";

const CONFIG_PATH = "config/data-delivery.json";
const INVALID_CONFIG = `${CONFIG_PATH} is invalid: expected only a single-line name and a valid email`;
const ConfiguredIdentitySchema = SafePersistDataCommitterSchema.extend({
  name: z.string().min(1).refine(name => name === name.trim() && !/[<>\x00-\x1f\x7f]/u.test(name)),
});

export async function resolvePublicationCommitter(root: string) {
  let text: string;
  try {
    text = await readFile(join(root, CONFIG_PATH), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new Error(`${CONFIG_PATH} is missing`);
    }
    throw new Error(`${CONFIG_PATH} could not be read`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(INVALID_CONFIG);
  }
  const parsed = ConfiguredIdentitySchema.safeParse(raw);
  if (!parsed.success) throw new Error(INVALID_CONFIG);
  return parsed.data;
}
