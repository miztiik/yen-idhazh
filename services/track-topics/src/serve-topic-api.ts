/** Start the track-topics listener with whichever model bindings its job provided. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { BINDING_ENV } from "../../faithfulness-scorer/src/declare-faithfulness-api";
import { SERVING_BINDING_ENV } from "@idhazh/llama-serving/binding";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { captureTopicFailure, TrackTopicsError } from "./capture-topic-failure";
import { createTopicApp } from "./create-topic-app";
import { loadTrackTopicsSettings } from "./declare-topic-settings";
import { createStoryEncoder } from "./encode-story-texts";
import { createGenerator, sha256 } from "./generate-text";
import { loadMetricRegistry } from "./load-metric-registry";
import { readMeasureTargets } from "./measure-topic-quality";
import { readStoreAccess } from "./open-store-clients";
import { readPublishedStories } from "./read-published-stories";
import { readSettingsInForce } from "./read-settings-in-force";
import { readTrackTopicsIdentity, TrackTopicsStartupSchema } from "./read-topic-startup";
import { createFaithfulnessScorer } from "./score-faithfulness";

export function runTopicApiServer() {
  return runHttpChild("TYPESCRIPT_API", captureTopicFailure(), message => {
    const startup = TrackTopicsStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = process.cwd();
        const settings = await readSettingsInForce(root, await loadTrackTopicsSettings(root));
        const targets = readMeasureTargets(await loadMetricRegistry(root), settings.quality.targets);
        const [label, digest, briefing, explain] = await Promise.all(
          [settings.labels.prompt_file, settings.digests.prompt_file, settings.briefing.prompt_file,
            settings.explanations.prompt_file]
            .map(file => readFile(join(root, file), "utf8")));
        const encoder = startup.encoder_binding === null ? null : await createStoryEncoder({
          root, settings, bindingFile: join(root, startup.encoder_binding), signal,
        });
        const serving = process.env[SERVING_BINDING_ENV] === undefined ? null : await createGenerator(root);
        const score = process.env[BINDING_ENV] === undefined ? null : await createFaithfulnessScorer(root);
        const identity = readTrackTopicsIdentity(startup, process.pid);
        const tree = {
          ...await readStoreAccess(root, settings),
          readDays: (days: readonly string[]) => readPublishedStories(root, settings.published_root, days),
        };
        signal.throwIfAborted();
        try {
          const server = await serveApiApp(startup.server, createApiApp({
            identity,
            create: () => createTopicApp({
              settings, targets,
              prompts: { label: label!, digest: digest!, briefing: briefing!, explain: explain! }, encoder,
              generate: serving?.generate ?? null,
              generation: serving && {
                ...serving.model, label_prompt_sha256: sha256(label!), digest_prompt_sha256: sha256(digest!),
                explain_prompt_sha256: sha256(explain!),
              },
              score,
              tree,
            }),
          }));
          return { server, ready: { ...identity, port: server.port } };
        } catch (error) {
          throw new TrackTopicsError("TYPESCRIPT_API_BIND_FAILED", "The track-topics listener could not start", error);
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runTopicApiServer();
  } catch {
    process.exitCode = 2;
  }
}
