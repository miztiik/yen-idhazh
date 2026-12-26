/** How does independent fixture orchestration hand named Digest JSON writes to their native owner? */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DigestDaySchema, DigestSourceFormSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { RunManifestSchema } from "@idhazh/common-contracts/schemas/run-manifest";
import { serializeRunManifest } from "@idhazh/common-contracts/serialize-run-manifest";
import { z } from "zod";
import { DigestItemIdSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { serializeDigestDay } from "./serialize-digest-artifacts";
import { packDigestVectors } from "./pack-digest-vectors";
import { projectDigestReaderNote } from "./project-digest-reader-note";

const configRoot = fileURLToPath(new URL("../../../config", import.meta.url));
const readerNoteFacts = z.array(z.strictObject({
  source_form: DigestSourceFormSchema,
  truncated: z.boolean(),
  source_word_count: z.int().nonnegative().nullable(),
  word_count: z.int().nonnegative(),
}));
const dayFiles = z.strictObject({
  days: z.array(DigestDaySchema),
  manifests: z.array(z.string()),
  visuals: z.unknown().optional(),
});

async function writeDays(root: string, request: unknown) {
  const { fixtureDayPath, writeFixtureFile } = await import("./write-canary-fixture-records");
  const { days, manifests, visuals } = dayFiles.parse(request);
  const writes = manifests.map(draft => {
    const manifest = RunManifestSchema.parse(JSON.parse(draft));
    return {
      path: fixtureDayPath(root, manifest.date, "run.json"),
      json: serializeRunManifest(manifest, { retainedJson: draft }),
    };
  });
  if (visuals !== undefined) {
    if (days.length !== 1 || days[0]!.items.length === 0) throw new Error("Chart fixtures require one populated day");
    const { prepareCanaryFixtureCharts } = await import("./prepare-canary-fixture-charts");
    const { day, charts } = await prepareCanaryFixtureCharts(days[0]!, visuals);
    days[0] = day;
    writes.push(...charts.map(chart => ({ ...chart, path: join(dirname(root), chart.path) })));
  }
  writes.push(...days.map(day => ({
    path: fixtureDayPath(root, day.date, "digest.json"), json: serializeDigestDay(day),
  })));
  if (new Set(writes.map(write => write.path)).size !== writes.length) throw new Error("Duplicate fixture file");
  for (const { path, json } of writes) await writeFixtureFile(path, json);
}

const gradedScores = z.strictObject({
  scores: z.array(z.number().min(0).max(1)),
  thresholds: z.strictObject({ band_high_min: z.number().min(0).max(1), band_medium_min: z.number().min(0).max(1) }),
});

async function run(command: string | undefined, root: string | undefined, state: string | undefined, request: unknown) {
  if (command === "reader-notes") return readerNoteFacts.parse(request).map(projectDigestReaderNote);
  if (command === "grade-scores") {
    const { scores, thresholds } = gradedScores.parse(request);
    const { gradeFaithfulness } = await import("./project-worker-item-to-digest-item");
    return scores.map(score => gradeFaithfulness(score, thresholds));
  }
  if (command === "encode-search") {
    const { encodeCanarySearch } = await import("./write-canary-fixture-records");
    return encodeCanarySearch(configRoot, request);
  }
  if (command === "pack-vectors") {
    const { ids, vectors } = z.strictObject({
      ids: z.array(DigestItemIdSchema), vectors: z.array(z.array(z.number())),
    }).parse(request);
    const { fixtureSearchModel } = await import("./write-canary-fixture-records");
    return packDigestVectors(ids, vectors, await fixtureSearchModel(configRoot));
  }
  if (root !== undefined && command === "write-days") return writeDays(root, request);
  if (root !== undefined && state !== undefined) {
    if (command === "write-records") {
      const { writeCanaryFixtureRecords } = await import("./write-canary-fixture-records");
      return writeCanaryFixtureRecords(root, state, configRoot, request);
    }
    if (command === "write-console-band") {
      const { writeCanaryFixtureBand } = await import("./write-canary-fixture-records");
      return writeCanaryFixtureBand(root, state, configRoot, request);
    }
    if (command === "write-inventory") {
      const names = z.strictObject({
        publicFiles: z.array(z.string()), stateFiles: z.array(z.string()),
      }).parse(request);
      const { writeNamedPublicationInventory } = await import("./record-digest-inventory");
      await writeNamedPublicationInventory({ publicRoot: root, stateRoot: state, ...names });
      return;
    }
  }
  throw new Error("Name a fixture operation and its required output roots");
}

if (import.meta.main) {
  const [command, root, state] = Bun.argv.slice(2);
  const result = await run(command, root, state, JSON.parse(await Bun.stdin.text()));
  if (result !== undefined) process.stdout.write(`${JSON.stringify(result)}\n`);
}
