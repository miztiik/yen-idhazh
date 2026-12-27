/** Temporary: which names does the naming model give topics of the last saved map? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkStoredNames } from "../src/check-topic-name";
import { createTopicApp } from "../src/create-topic-app";
import {
  StorySchema, SUGGEST_TOPIC_NAMES_PATH, SuggestTopicNamesResponseSchema, TopicSchema, type TopicMap,
} from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { createGenerator, type Generate } from "../src/generate-text";
import { isHeldOut } from "../src/hold-out-headlines";
import { keywordTitle } from "../src/label-story-topic";
import { listTopicClusters } from "../src/list-topic-clusters";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { readMeasureTargets } from "../src/measure-topic-quality";
import { requestTopicName } from "../src/request-topic-name";

const root = process.cwd();
const saved = JSON.parse(await readFile(join(root, process.env.TOPIC_MAP!), "utf8"));
const map = {
  topics: TopicSchema.array().parse(saved.topics),
  story_groups: saved.story_groups,
  stories: StorySchema.array().parse(saved.stories),
} as Pick<TopicMap, "topics" | "story_groups" | "stories">;

// As on the first run after the prompt changes: every name is asked again.
const savedNames = new Map(map.topics.map(topic => [topic.topic_id, topic.label]));
for (const topic of map.topics) {
  Object.assign(topic, {
    label: keywordTitle(topic.keywords.map(keyword => keyword.term)), summary: null,
    label_reason: "not_labelled", label_check: "not_checked",
  });
}

const settings = await loadTrackTopicsSettings(root);
const system = await readFile(join(root, settings.labels.prompt_file), "utf8");
const serving = await createGenerator(root);
let exchange: { user?: string; reply?: string; error?: string } = {};
const generate: Generate = async input => {
  exchange.user = input.user;
  try {
    return exchange.reply = await serving.generate(input);
  } catch (error) {
    exchange.error = String(error);
    throw error;
  }
};
const app = createTopicApp({
  settings, targets: readMeasureTargets(await loadMetricRegistry(root), settings.quality.targets),
  prompts: { label: system, digest: "unused", briefing: "unused" }, encoder: null, generate, generation: null,
  score: null,
});

const clusters = listTopicClusters(map);
const ranked = [...map.topics].sort((a, b) => b.story_count - a.story_count).slice(0, settings.labels.max_topics);
const spread = [0.25, 0.5, 0.75, 1].map(share => ranked[Math.min(ranked.length - 1, Math.floor(share * ranked.length))]!);
const chosen = [...new Set([...ranked.slice(0, 6), ...spread])];

const results: Record<string, unknown>[] = [];
for (const topic of chosen) {
  exchange = {};
  const started = performance.now();
  const response = await app.fetch(new Request(`http://127.0.0.1${SUGGEST_TOPIC_NAMES_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(requestTopicName({ topic, topics: map.topics, clusters, settings: settings.labels })),
  }));
  if (response.status !== 200) throw new Error(`The naming route refused with ${response.status}`);
  const name = SuggestTopicNamesResponseSchema.parse(await response.json());
  Object.assign(topic, { label: name.title, summary: name.summary, label_reason: name.reason, label_check: name.check });
  const headlines = (held: boolean) => clusters.get(topic.topic_id)!
    .filter(cluster => isHeldOut(cluster.key, settings.labels.audit_share) === held).slice(0, 5)
    .map(cluster => cluster.stories[0]!.title);
  results.push({
    topic_id: topic.topic_id, stories: topic.story_count, clusters: clusters.get(topic.topic_id)!.length,
    seconds: Math.round((performance.now() - started) / 1000), saved_name: savedNames.get(topic.topic_id),
    title: name.title, summary: name.summary, reason: name.reason, check: name.check,
    ...exchange, read_headlines: headlines(false), held_out_headlines: headlines(true),
  });
  process.stdout.write(`${JSON.stringify(results.at(-1))}\n`);
}
checkStoredNames(map.topics, clusters, settings.labels);
for (const result of results) result.stored_check = map.topics.find(topic => topic.topic_id === result.topic_id)!.label_check;

await mkdir(join(root, "backend/var/tmp-try"), { recursive: true });
await writeFile(join(root, "backend/var/tmp-try/names.json"), JSON.stringify({ model: serving.model, results }, null, 2));
for (const result of results) {
  process.stdout.write(`${result.topic_id} | ${result.title} | ${result.reason ?? "model"} | ${result.stored_check}\n`);
}
