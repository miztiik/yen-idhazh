/** Which model did the reader choose on this device? */
import { z } from "zod";

export const MODEL_CHOICE_KEY = "idhazh:chat-model";
export const MODEL_CHOICE_VERSION = "2026-12-26";
export const MODEL_CHOICE_CHANGELOG = [{
  version: "2026-12-26",
  change: "Declare the choice: the chosen model's repository, or null for Automatic.",
  why: "A reader who chose a model keeps it on their next visit.",
}] as const;

export const ModelChoiceSchema = z.strictObject({
  version: z.literal(MODEL_CHOICE_VERSION),
  repo: z.string().nullable(),
});

/** Automatic for a missing, unreadable or older record. */
export function readModelChoice(storage: Pick<Storage, "getItem">): string | null {
  try {
    const parsed = ModelChoiceSchema.safeParse(JSON.parse(storage.getItem(MODEL_CHOICE_KEY) ?? "null"));
    return parsed.success ? parsed.data.repo : null;
  } catch {
    return null;
  }
}

export function writeModelChoice(storage: Pick<Storage, "setItem">, repo: string | null): void {
  try {
    storage.setItem(MODEL_CHOICE_KEY, JSON.stringify({ version: MODEL_CHOICE_VERSION, repo }));
  } catch {
    // A full or blocked store only means this visit's choice is not remembered.
  }
}
