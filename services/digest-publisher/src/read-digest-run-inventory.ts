/** Which files supply the digest run's pre-manifest inventory measurement? */
import { DateStampSchema, DigestItemIdSchema } from "@idhazh/common-contracts";
import type { DigestPayloadInventoryBase } from "../../../backend/digest-publication/src/measure-digest-payload-inventory";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";

export async function readDigestRunInventory(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
}): Promise<DigestPayloadInventoryBase> {
  const publicRoot = "frontend/public";
  const directory = `${publicRoot}/digest/${DateStampSchema.parse(input.date).replaceAll("-", "/")}`;
  const catalogPath = `${publicRoot}/publication.json`;
  const charts = (await input.snapshot.listDayEntries(directory)).flatMap(({ path }) => {
    const name = path.slice(directory.length + 1);
    return name.endsWith(".json") && DigestItemIdSchema.safeParse(name.slice(0, -5)).success ? [path] : [];
  });
  const files = await input.snapshot.readNamed([
    catalogPath, `${directory}/digest.json`, `${directory}/run.json`, ...charts,
  ]);
  const catalog = files.get(catalogPath);
  if (catalog == null) throw new Error("Publication inventory is absent from the base");
  files.delete(catalogPath);
  return {
    inventory: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(catalog.bytes)),
    dayFileSizes: new Map([...files].flatMap(([path, file]) =>
      file === null ? [] : [[path.slice(publicRoot.length + 1), file.bytes.length] as const])),
  };
}
