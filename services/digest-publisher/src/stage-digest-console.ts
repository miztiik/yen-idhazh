/** How is a console band rebuilt from the same base as its staged day? */
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DateStampSchema } from "@idhazh/common-contracts";
import { prepareConsoleBand } from "../../../backend/digest-publication/src/prepare-console-band";
import { recordDigestMonthInventory } from "../../../backend/digest-publication/src/record-digest-inventory";
import type { PublisherBaseSnapshot, PublisherWrite } from "./publisher-base-snapshot";
import type { DigestCandidateStaging, DigestStagingRegistrations } from "./stage-digest-candidate";

type ConsoleInput = Parameters<typeof prepareConsoleBand>[0];

export async function stageDigestConsole(input: {
  snapshot: PublisherBaseSnapshot;
  candidate: DigestCandidateStaging;
  registrations: DigestStagingRegistrations;
  date: string;
  generatedAt: string;
  configRoot: string;
  settings: ConsoleInput["settings"];
  requiredFeedDays: number;
  sources: ConsoleInput["sources"];
  compaction: ConsoleInput["compaction"];
  signal: AbortSignal;
}) {
  const { snapshot, candidate, registrations, signal } = input;
  signal.throwIfAborted();
  if (candidate.baseCommit !== snapshot.baseCommit || registrations.repository !== snapshot.repositoryRoot
    || candidate.inventory === null) {
    throw new Error("Console staging requires a changed candidate from the same base");
  }
  const date = DateStampSchema.parse(input.date);
  const clock = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(clock.valueOf()) || clock.toISOString().slice(0, 10) !== date) {
    throw new Error("Console staging requires a real UTC day");
  }
  const partition = date.replaceAll("-", "/");
  const manifestPath = `frontend/public/digest/${partition}/run.json`;
  const metricsPath = `state/${registrations.metricsPrefix}/${partition}.json`;
  const bandPath = "frontend/public/console/band.json";
  const inventoryPath = "frontend/public/publication.json";
  if (candidate.inventory.path !== inventoryPath) throw new Error("Candidate inventory path is invalid");
  const overlay = [manifestPath, ...(registrations.metricsActive ? [metricsPath] : [])];
  for (const path of overlay) {
    signal.throwIfAborted();
    const source = join(snapshot.outputRoot, ...path.split("/"));
    const destination = join(snapshot.inputRoot, ...path.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination);
  }
  const prepared = await prepareConsoleBand({
    digestRoot: join(snapshot.inputRoot, "frontend", "public", "digest"),
    stateRoot: join(snapshot.inputRoot, "state"),
    configRoot: input.configRoot,
    today: date,
    generatedAt: input.generatedAt,
    settings: input.settings,
    requiredFeedDays: input.requiredFeedDays,
    sources: input.sources,
    compaction: input.compaction,
  });
  signal.throwIfAborted();
  const output = join(snapshot.outputRoot, ...bandPath.split("/"));
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, prepared.json, { signal });
  await recordDigestMonthInventory(join(snapshot.outputRoot, "frontend", "public"), date.slice(0, 7));
  const base = (await snapshot.readNamed([bandPath])).get(bandPath);
  const bytes = await readFile(output);
  const writes: PublisherWrite[] = base == null || !bytes.equals(base.bytes)
    ? [{ kind: "replace", path: bandPath, sourcePath: bandPath }] : [];
  return {
    writes, permissions: { add: [], replace: [bandPath], delete: [] },
    warnings: prepared.warnings, band: prepared.band,
  };
}
