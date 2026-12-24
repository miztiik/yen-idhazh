/** Which committed listener serves the pipeline APIs? */
import { join } from "node:path";
import { z } from "zod";
import { ApiGroupSchema } from "./declare-api-identity";
import type { ApiGroup } from "./declare-api-identity";

export const HONO_SETTINGS_VERSION = "2026-12-23T23:00";
const LIVE_SETTINGS_VERSION = "2026-12-23T15:30";
const PAGES_SETTINGS_VERSION = "2026-12-23T13:00";
const LLAMA_SETTINGS_VERSION = "2026-12-23";
const GARDENER_SETTINGS_VERSION = "2026-12-21";
const PUBLISHER_SETTINGS_VERSION = "2026-12-19";
const SEARCH_SETTINGS_VERSION = "2026-12-17";
const FAITHFULNESS_SETTINGS_VERSION = "2026-12-16";
const ENCODER_SETTINGS_VERSION = "2026-12-08";
const SIMILARITY_SETTINGS_VERSION = "2026-12-07";
const CORPUS_SETTINGS_VERSION = "2026-12-06";
export const ListenerAddressSchema = z.strictObject({
  hostname: z.enum(["127.0.0.1", "::1"]),
  port: z.int().positive().max(65535),
});

export const SupervisionSettingsSchema = z.strictObject({
  readiness_timeout_ms: z.int().positive(),
  shutdown_timeout_ms: z.int().positive(),
  forced_exit_timeout_ms: z.int().positive(),
});
export type SupervisionSettings = z.infer<typeof SupervisionSettingsSchema>;

export const HonoServerSettingsSchema = z.strictObject({
  ...ListenerAddressSchema.shape,
  idle_timeout_seconds: z.int().positive().max(255),
  supervision: SupervisionSettingsSchema,
});
export type HonoServerSettings = z.infer<typeof HonoServerSettingsSchema>;

const SharedSettings = {
  idle_timeout_seconds: HonoServerSettingsSchema.shape.idle_timeout_seconds,
  supervision: SupervisionSettingsSchema,
};
const LiveApiGroupSchema = ApiGroupSchema.exclude(["track-topics"]);
const PagesApiGroupSchema = LiveApiGroupSchema.exclude(["live-telemetry"]);
const LlamaApiGroupSchema = PagesApiGroupSchema.exclude(["pages-publication"]);
const GardenerApiGroupSchema = LlamaApiGroupSchema.exclude(["llama-serving"]);
const PublisherApiGroupSchema = GardenerApiGroupSchema.exclude(["gardener"]);
const HistoricalApiGroupSchema = z.enum([
  ...PublisherApiGroupSchema.exclude(["top-stories", "digest-publisher"]).options, "assembly",
]);
const FaithfulnessApiGroupSchema = HistoricalApiGroupSchema.exclude(["search-encoder"]);
const EncoderApiGroupSchema = FaithfulnessApiGroupSchema.exclude(["faithfulness-scorer"]);
const SimilarityApiGroupSchema = EncoderApiGroupSchema.exclude(["text-encoder"]);
const CorpusApiGroupSchema = SimilarityApiGroupSchema.exclude(["similarity-judge"]);
const ConfiguredAddressSchema = ListenerAddressSchema.extend({ supervision: SupervisionSettingsSchema.optional() });
export const HonoServerConfigSchema = z.discriminatedUnion("version", [
  z.strictObject({
    ...SharedSettings,
    version: z.literal(HONO_SETTINGS_VERSION),
    listeners: z.record(ApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(LIVE_SETTINGS_VERSION),
    listeners: z.record(LiveApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(PAGES_SETTINGS_VERSION),
    listeners: z.record(PagesApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(LLAMA_SETTINGS_VERSION),
    listeners: z.record(LlamaApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(GARDENER_SETTINGS_VERSION),
    listeners: z.record(GardenerApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(PUBLISHER_SETTINGS_VERSION),
    listeners: z.record(PublisherApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(SEARCH_SETTINGS_VERSION),
    listeners: z.record(HistoricalApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(FAITHFULNESS_SETTINGS_VERSION),
    listeners: z.record(FaithfulnessApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(ENCODER_SETTINGS_VERSION),
    listeners: z.record(EncoderApiGroupSchema, ConfiguredAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(SIMILARITY_SETTINGS_VERSION),
    listeners: z.record(SimilarityApiGroupSchema, ListenerAddressSchema),
  }),
  z.strictObject({
    ...SharedSettings,
    version: z.literal(CORPUS_SETTINGS_VERSION),
    listeners: z.record(CorpusApiGroupSchema, ListenerAddressSchema),
  }),
]).superRefine((value, context) => {
  const addresses = new Set<string>();
  for (const [group, listener] of Object.entries(value.listeners)) {
    const address = apiOrigin(listener);
    if (addresses.has(address)) context.addIssue({
      code: "custom", path: ["listeners", group, "port"],
      message: "API server groups require distinct listener addresses",
    });
    addresses.add(address);
  }
  if ((value.version === HONO_SETTINGS_VERSION || value.version === LIVE_SETTINGS_VERSION
    || value.version === PAGES_SETTINGS_VERSION || value.version === LLAMA_SETTINGS_VERSION
    || value.version === GARDENER_SETTINGS_VERSION || value.version === PUBLISHER_SETTINGS_VERSION
    || value.version === SEARCH_SETTINGS_VERSION || value.version === FAITHFULNESS_SETTINGS_VERSION
    || value.version === ENCODER_SETTINGS_VERSION)
    && value.listeners["text-encoder"].supervision === undefined) {
    context.addIssue({
      code: "custom", path: ["listeners", "text-encoder", "supervision"],
      message: "The text encoder must declare its model-loading and cleanup deadlines",
    });
  }
  if ((value.version === HONO_SETTINGS_VERSION || value.version === LIVE_SETTINGS_VERSION
    || value.version === PAGES_SETTINGS_VERSION || value.version === LLAMA_SETTINGS_VERSION)
    && value.listeners["llama-serving"].supervision === undefined) {
    context.addIssue({
      code: "custom", path: ["listeners", "llama-serving", "supervision"],
      message: "Llama serving must declare its model startup and cleanup deadlines",
    });
  }
}).meta({
  version: HONO_SETTINGS_VERSION,
  readCompatibility: "Read the previous maps for their declared groups only.",
  changelog: [
    { version: HONO_SETTINGS_VERSION, change: "Add the job-local track-topics listener." },
    { version: LIVE_SETTINGS_VERSION, change: "Add the job-local live telemetry listener." },
    { version: PAGES_SETTINGS_VERSION, change: "Add the job-local pages publication listener." },
    { version: LLAMA_SETTINGS_VERSION, change: "Add the job-local llama serving listener." },
    { version: GARDENER_SETTINGS_VERSION, change: "Add the job-local gardener." },
    { version: PUBLISHER_SETTINGS_VERSION, change: "Rename Top stories and add the job-local digest publisher." },
    { version: SEARCH_SETTINGS_VERSION, change: "Add the job-local search encoder." },
    { version: FAITHFULNESS_SETTINGS_VERSION, change: "Add the job-local faithfulness scorer." },
  ],
});

type HonoServerConfig = z.infer<typeof HonoServerConfigSchema>;
type ConfiguredAddress = z.infer<typeof ConfiguredAddressSchema>;

// Each map version serves only the groups it declared; a version missing from this table fails to compile.
const GROUPS_BY_MAP_VERSION = {
  [HONO_SETTINGS_VERSION]: ApiGroupSchema,
  [LIVE_SETTINGS_VERSION]: LiveApiGroupSchema,
  [PAGES_SETTINGS_VERSION]: PagesApiGroupSchema,
  [LLAMA_SETTINGS_VERSION]: LlamaApiGroupSchema,
  [GARDENER_SETTINGS_VERSION]: GardenerApiGroupSchema,
  [PUBLISHER_SETTINGS_VERSION]: PublisherApiGroupSchema,
  [SEARCH_SETTINGS_VERSION]: HistoricalApiGroupSchema,
  [FAITHFULNESS_SETTINGS_VERSION]: FaithfulnessApiGroupSchema,
  [ENCODER_SETTINGS_VERSION]: EncoderApiGroupSchema,
  [SIMILARITY_SETTINGS_VERSION]: SimilarityApiGroupSchema,
  [CORPUS_SETTINGS_VERSION]: CorpusApiGroupSchema,
} satisfies Record<HonoServerConfig["version"], z.ZodType<string>>;

export function selectHonoSettings(input: unknown, group: ApiGroup): HonoServerSettings {
  const selected = ApiGroupSchema.parse(group);
  const config = HonoServerConfigSchema.parse(input);
  const declared = GROUPS_BY_MAP_VERSION[config.version].safeParse(selected);
  const listeners: Readonly<Record<string, ConfiguredAddress | undefined>> = config.listeners;
  const address = declared.success ? listeners[declared.data] : undefined;
  if (address === undefined) throw new Error("The selected API listener is not configured");
  return HonoServerSettingsSchema.parse({
    hostname: address.hostname, port: address.port, idle_timeout_seconds: config.idle_timeout_seconds,
    supervision: address.supervision ?? config.supervision,
  });
}

export async function loadHonoSettings(root: string, group: ApiGroup): Promise<HonoServerSettings> {
  return selectHonoSettings(await Bun.file(join(root, "config", "hono-server.json")).json(), group);
}

export function apiOrigin(settings: Pick<HonoServerSettings, "hostname" | "port">): string {
  return `http://${settings.hostname === "::1" ? "[::1]" : settings.hostname}:${settings.port}`;
}
