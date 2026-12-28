/** Which settings does one evaluation arm answer with: the committed ones, with its overrides? */
import { join } from "node:path";
import { BrowserChatSettingsSchema, type BrowserChatSettings } from "@idhazh/curious-chat/chat-config";
import { z } from "zod";

export const ARMS_PATH = "tools/curious-chat-eval/eval-arms.json";
type Overrides = { [key: string]: unknown };
const Arms = z.record(z.string(), z.record(z.string(), z.unknown()));

const isObject = (value: unknown): value is Overrides =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function override(base: Overrides, over: Overrides): Overrides {
  return Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(over)])].map(key => {
    const [ours, theirs] = [base[key], over[key]];
    if (theirs === undefined) return [key, ours];
    return [key, isObject(ours) && isObject(theirs) ? override(ours, theirs) : theirs];
  }));
}

/** An arm that names a setting the config does not declare, or breaks one, is refused. */
export async function readEvalArm(root: string, arm: string, settings: BrowserChatSettings): Promise<BrowserChatSettings> {
  const arms = Arms.parse(await Bun.file(join(root, ARMS_PATH)).json());
  const overrides = arms[arm];
  if (!overrides) throw new Error(`--arm must name an arm of ${ARMS_PATH}: ${Object.keys(arms).join(", ")}`);
  return BrowserChatSettingsSchema.parse(override(settings, overrides));
}
