/** How many articles did each named day publish, and how many of the newest one's were cut short? */
import { join } from "node:path";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { readOptionalEvidence } from "./read-console-manifest-history";
import { validateInventory } from "./record-digest-inventory";

/**
 * The counts come from `publication.json` beside the digest tree, so no past day file is opened for them;
 * only the newest day's own file is read, for its cut flags. A day either source does not hold is unknown.
 */
export async function readConsoleDayCounts(input: { digestRoot: string; dates: readonly string[] }) {
  const inventory = await readOptionalEvidence(join(input.digestRoot, ".."), "publication.json");
  const items = new Map(inventory === null ? [] : (validateInventory(JSON.parse(inventory)).entries ?? [])
    .filter(entry => entry.root === "public").map(entry => [entry.path, entry.items]));
  const published: Record<string, number> = {};
  for (const date of input.dates) {
    const count = items.get(`digest/${date.replaceAll("-", "/")}/digest.json`);
    if (count !== undefined) published[date] = count;
  }
  const newest = input.dates.at(-1);
  const day = newest === undefined ? null
    : await readOptionalEvidence(input.digestRoot, `${newest.replaceAll("-", "/")}/digest.json`);
  const readInPart = day === null ? null : DigestDaySchema.parse(JSON.parse(day)).items.filter(item => item.truncated).length;
  return { published, readInPart };
}
