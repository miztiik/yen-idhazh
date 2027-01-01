/** Does each service's settings file keep the contract its own service reads it with? */
import { join } from "node:path";
import { RunLogSettingsSchema } from "../../../../packages/common-contracts/src/load-run-log-settings";
import { FeedIngestConfigSchema } from "@idhazh/common-contracts";
import { ThinkleExamplesSchema } from "@idhazh/common-contracts/config-files/thinkle-examples";
import { ThinkleSettingsSchema } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ThinkleTrialSetSchema } from "@idhazh/common-contracts/config-files/thinkle-trial-set";
import { ChatConfigSchema } from "../../../../packages/curious-chat/src/declare-chat-config";
import { buildLineRecipe } from "../../../../services/cluster-stories/src/build-line-recipe";
import { LINE_REPLAY_ARMS, LineReplaySettings } from "../../../../services/cluster-stories/src/declare-line-replay";
import { loadClusterRecipe, loadClusterSettings } from "../../../../services/cluster-stories/src/load-cluster-settings";
import {
  loadDataDeliveryConfig, loadDataDeliveryServiceConfig,
} from "../../../../services/data-delivery/src/load-delivery-service-config";
import { DigestConsoleSettingsSchema } from "../../../../services/digest-publisher/src/read-digest-console-settings";
import { parseDigestIntakeSettings } from "../../../../services/digest-publisher/src/read-digest-intake-settings";
import { DigestPublisherSettingsSchema } from "../../../../services/digest-publisher/src/read-digest-publisher-settings";
import { DigestReviewSettingsSchema } from "../../../../services/digest-publisher/src/run-digest-review";
import { DigestTrialPolicySchema } from "../../../../services/digest-worker/src/read-digest-trial-policy";
import { StoryFactsSettingsSchema } from "../../../../services/digest-worker/src/read-story-facts-settings";
import { ServiceSettingsSchema } from "../../../../services/feed-ingest-plan/src/config/service-settings";
import { CorpusSettingsSchema } from "../../../../services/harvest-corpus/src/load-corpus-settings";
import { ServiceConfigSchema as FingerprintServiceSchema } from "../../../../services/host-fingerprints/src/config";
import { ProbeConfigSchema } from "../../../../services/host-probes/src/config";
import { LiveConfigSchema } from "../../../../services/live-telemetry/src/load-live-config";
import { ServingSettingsSchema as LlamaServingSchema } from "../../../../services/llama-serving/src/load-serving-settings";
import { PagesConfigSchema } from "../../../../services/pages-publication/src/load-pages-config";
import { StateConfigSchema } from "../../../../services/persist-state/src/load-state-config";
import { ServingSettingsSchema as LitertServingSchema } from "../../../../services/serve-litert/src/declare-serving-contracts";
import { HonoServerConfigSchema } from "../../../../services/serve-pipeline-apis/src/load-settings";
import { GraphConfigSchema } from "../../../../services/store-graph/src/load-graph-config";
import { VectorConfigSchema } from "../../../../services/store-vectors/src/load-vector-config";
import { ModelRegistrySchema } from "../../../../services/synthesize-speech/src/declare-model-registry";
import { SpeechSettingsSchema } from "../../../../services/synthesize-speech/src/declare-speech-settings";
import { TopStoriesServiceConfigSchema } from "../../../../services/top-stories/src/load-top-stories-config";
import { TopicFactSettingsSchema } from "../../../../services/track-topics/src/declare-fact-settings";
import { NarrationSettingsSchema, NewsReadingCasesSchema } from "../../../narrate-digest/src/declare-narration-config";
import { type ConfigCheck, hold, refuse } from "../declare-config-check";

/** One file, one schema. */
const SERVICE_SCHEMAS = {
  "hono-server.json": HonoServerConfigSchema,
  "live-telemetry.json": LiveConfigSchema,
  "pages-publication.json": PagesConfigSchema,
  "persist-state.json": StateConfigSchema,
  "store-graph.json": GraphConfigSchema,
  "store-vectors.json": VectorConfigSchema,
  "llama-serving.json": LlamaServingSchema,
  "serve-litert.json": LitertServingSchema,
  "top-stories.json": TopStoriesServiceConfigSchema,
  "host-fingerprints.json": FingerprintServiceSchema,
  "host-probes.json": ProbeConfigSchema,
  "feed-ingest-plan.json": FeedIngestConfigSchema,
  "feed-ingest-plan-service.json": ServiceSettingsSchema,
  "corpus-harvester/harvest-corpus.json": CorpusSettingsSchema,
  "curious-chat/settings.json": ChatConfigSchema,
  "digest-publisher.json": DigestPublisherSettingsSchema,
  "digest-publisher-console.json": DigestConsoleSettingsSchema,
  "digest-review.json": DigestReviewSettingsSchema,
  "pipeline-tests.json": DigestTrialPolicySchema,
  "story-facts.json": StoryFactsSettingsSchema,
  "topic-story-facts.json": TopicFactSettingsSchema,
  "run-log.json": RunLogSettingsSchema,
  "synthesize-speech/settings.json": SpeechSettingsSchema,
  "synthesize-speech/models.json": ModelRegistrySchema,
  "narrate-digest/settings.json": NarrationSettingsSchema,
  "narrate-digest/news-reading-cases.json": NewsReadingCasesSchema,
  "thinkle/settings.json": ThinkleSettingsSchema,
  "thinkle/thinkle-examples.json": ThinkleExamplesSchema,
  "thinkle/trial-set.json": ThinkleTrialSetSchema,
};
const CLUSTER_FILES = ["cluster-stories/settings.json", "cluster-stories/presets/initial.json"];
const LINE_REPLAY = "cluster-stories/line-replay.json";
const DELIVERY_FILES = ["data-delivery.json", "data-delivery-service.json", "push-retry.json"];
const INTAKE = "digest-publisher-intake.json";

export const serviceSettingsCheck: ConfigCheck = {
  name: "service settings",
  files: () => [...Object.keys(SERVICE_SCHEMAS), ...CLUSTER_FILES, LINE_REPLAY, ...DELIVERY_FILES, INTAKE],
  async run(tree) {
    for (const [file, schema] of Object.entries(SERVICE_SCHEMAS)) await hold<unknown>(tree, file, schema);
    await loadDataDeliveryConfig(tree.root);
    await loadDataDeliveryServiceConfig(tree.root);
    const cluster = await loadClusterSettings(join(tree.configRoot, "cluster-stories", "settings.json"));
    const recipe = await loadClusterRecipe(tree.root, cluster);
    const replay = await hold(tree, LINE_REPLAY, LineReplaySettings);
    for (const arm of LINE_REPLAY_ARMS) {
      for (const line of replay.line_values) {
        try { buildLineRecipe(recipe, arm, line); }
        catch { refuse(LINE_REPLAY, `line_values: ${line} makes no valid ${arm} recipe`); }
      }
    }
    parseDigestIntakeSettings(await tree.json(INTAKE));
  },
};
