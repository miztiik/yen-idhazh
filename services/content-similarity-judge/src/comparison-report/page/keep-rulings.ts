/** Where do a person's rulings live until they are exported for the next render? */
import type { Ruling } from "../../declare-canary-report";

const CHOICES: readonly Ruling[] = ["same", "different", "skip"];
const STORAGE_KEY = "judge-report.rulings";

/** RulingsSchema reads this back; render-canary-matrix-report.test.ts holds the two in step. */
export const rulingsDocument = (version: string, rulings: Readonly<Record<string, Ruling>>) => ({
  version,
  rulings: Object.keys(rulings).filter(key => CHOICES.includes(rulings[key]!)).sort()
    .map(pair_key => ({ pair_key, ruling: rulings[pair_key]! })),
});

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export type RulingStore = ReturnType<typeof createRulingStore>;

export function createRulingStore(fromFile: Readonly<Record<string, Ruling>>, version: string, storage: Storage | null) {
  let kept: Record<string, Ruling> = {};
  let storable = storage !== null;
  try {
    const found = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    for (const [key, value] of Object.entries(found)) if (CHOICES.includes(value as Ruling)) kept[key] = value as Ruling;
  } catch {
    storable = false;
  }
  let merged = { ...fromFile, ...kept };
  const listeners: (() => void)[] = [];
  return {
    all: (): Readonly<Record<string, Ruling>> => merged,
    get storable() {
      return storable;
    },
    unexported: () => Object.keys(kept).filter(key => kept[key] !== fromFile[key]).length,
    set(key: string, ruling: Ruling) {
      kept = { ...kept, [key]: ruling };
      merged = { ...fromFile, ...kept };
      try {
        storage?.setItem(STORAGE_KEY, JSON.stringify(kept));
      } catch {
        storable = false;
      }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.push(listener);
    },
    download() {
      const text = `${JSON.stringify(rulingsDocument(version, merged), null, 2)}\n`;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      link.download = "rulings.json";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
  };
}
