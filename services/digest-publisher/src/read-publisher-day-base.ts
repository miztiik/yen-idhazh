/** Which day, manifest and immutable fragments are present on the fetched base? */
import { DateStampSchema } from "@idhazh/common-contracts";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { DigestRunFragmentSchema } from "@idhazh/common-contracts/schemas/digest-run-fragment";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";

export async function readPublisherDayBase(input: {
  snapshot: PublisherBaseSnapshot;
  date: string;
  digestRoot: string;
  fragmentsRoot: string;
}) {
  const date = DateStampSchema.parse(input.date);
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant.valueOf()) || instant.toISOString().slice(0, 10) !== date) {
    throw new Error("Publisher day must be a real UTC date");
  }
  const partition = date.replaceAll("-", "/");
  const dayPath = `${input.digestRoot}/${partition}/digest.json`;
  const manifestPath = `${input.digestRoot}/${partition}/run.json`;
  const fragmentDirectory = `${input.fragmentsRoot}/${partition}`;
  const files = await input.snapshot.readNamed([dayPath, manifestPath]);
  const dayFile = files.get(dayPath);
  const manifestFile = files.get(manifestPath);
  if ((dayFile == null) !== (manifestFile == null)) throw new Error("Base digest day and manifest must both exist");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const dayJson = dayFile ? decoder.decode(dayFile.bytes) : null;
  const manifestJson = manifestFile ? decoder.decode(manifestFile.bytes) : null;
  const day = dayJson === null ? null : DigestDaySchema.parse(JSON.parse(dayJson));
  const manifest = manifestJson === null ? null : RunManifestSchema.parse(JSON.parse(manifestJson));
  if ((day !== null && day.date !== date) || (manifest !== null && manifest.date !== date)) {
    throw new Error("Base digest evidence belongs to another day");
  }
  const paths = await input.snapshot.listDayFiles(fragmentDirectory, ".json");
  const entries = await input.snapshot.readNamed(paths);
  const fragments = paths.map(path => {
    const file = entries.get(path);
    if (!file) throw new Error("Base fragment disappeared from its fixed revision");
    const fragment = DigestRunFragmentSchema.parse(JSON.parse(decoder.decode(file.bytes)));
    if (fragment.date !== date || path !== `${fragmentDirectory}/${fragment.run_id}.json`) {
      throw new Error("Base fragment identity differs from its named location");
    }
    return fragment;
  });
  if (new Set(fragments.map(fragment => fragment.run_id)).size !== fragments.length) {
    throw new Error("Base fragments repeat a run identity");
  }
  return { day, dayJson, manifest, manifestJson, fragments };
}
