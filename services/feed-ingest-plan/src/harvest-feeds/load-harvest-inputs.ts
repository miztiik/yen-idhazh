/** Which authored inputs and resolved source policies govern this harvest? */
import { createHash } from "node:crypto";
import { z } from "zod";
import { SourceConfigSchema, SourcesFileSchema, SourceSnapshotSchema } from "@idhazh/common-contracts";
import type { SourceSnapshot } from "@idhazh/common-contracts";
import { loadPlanningConfig } from "../config/resolve-policy";
import { ExtractionControlsSchema } from "./extraction-controls";
import { EXTRACTOR_VERSION, SANITIZER_FINGERPRINT } from "./extraction-provenance";
import { PublisherDefinitionSchema, validatePublisherReferences } from "../publisher-catalog";
import { validateSemanticSelectors } from "./semantic-extractor";
export type { ExtractionControls } from "./extraction-controls";

const SourcesSchema = SourcesFileSchema.extend({
  retired: z.array(SourceConfigSchema.refine(source => source.status === "retired", {
    message: "retired entries must have retired status and a retirement date",
  })).default([]),
  publishers: z.array(PublisherDefinitionSchema).default([]),
});
const ExtractionSchema = z.object({
  extract: ExtractionControlsSchema.omit({ semantic_fallback: true, press_release_filter: true, report_styled_hidden_words: true }),
});
export type ConfiguredSource = z.infer<typeof SourceConfigSchema>;
export type HarvestInputs = ReturnType<typeof loadHarvestInputs>;

/** One rule set governs config/sources.json and any sources file a workflow names. */
export function parseSources(raw: unknown) {
  const { feeds, retired, publishers } = SourcesSchema.parse(raw);
  validatePublisherReferences(publishers, [...feeds, ...retired]);
  const ids = [...feeds, ...retired].map(source => source.id);
  if (new Set(ids).size !== ids.length) throw new Error("source ids must be distinct");
  return { feeds, retired, publishers };
}

export function loadHarvestInputs(raw: {
  config: unknown; sources: unknown; extraction: unknown;
}) {
  const planning = loadPlanningConfig(raw.config);
  const { feeds: sources, retired, publishers } = parseSources(raw.sources);
  const extraction_settings = ExtractionSchema.parse(raw.extraction);
  const extraction = ExtractionControlsSchema.parse({
    ...extraction_settings.extract, semantic_fallback: planning.config.harvest.semantic_fallback,
    press_release_filter: planning.config.content_filters.press_release,
    report_styled_hidden_words: planning.config.concealed_text.report_styled_hidden_words,
  });
  validateSemanticSelectors(extraction.semantic_fallback);
  // This digest covers every validated input that can change harvested content or provenance.
  const { workflow_reporting, ...contentConfig } = planning.config;
  const snapshot = {
    config: contentConfig, sources, retired, publishers, extraction,
    extractor_version: EXTRACTOR_VERSION, sanitizer_version: SANITIZER_FINGERPRINT,
  };
  const config_sha256 = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  return { ...planning, sources, retired_sources: retired, publishers, extraction, extraction_settings, config_sha256 };
}

export async function readHarvestInputs(paths: {
  config: string; sources: string; extraction: string;
}): Promise<HarvestInputs> {
  const [config, sources, extraction] = await Promise.all([
    Bun.file(paths.config).json(),
    Bun.file(paths.sources).json(), Bun.file(paths.extraction).json(),
  ]);
  return loadHarvestInputs({ config, sources, extraction });
}

export function sourceSnapshot(source: ConfiguredSource): SourceSnapshot {
  return SourceSnapshotSchema.parse({
    feed_id: source.id, feed_url: source.url, title: source.title,
    publisher_id: source.publisher_id, status: source.status, weight: source.weight,
  });
}
