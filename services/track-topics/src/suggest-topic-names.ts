/** Which name does one topic take: the model's, or else the best phrase its headlines share? */
import { findsUnsupportedWords } from "./check-generated-text";
import { clusterTexts, createNameCheck } from "./check-topic-name";
import type { LabelReason, NameCheck, SuggestTopicNamesRequest } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { Generate } from "./generate-text";
import { isHeldOut } from "./hold-out-headlines";
import { labelStoryTopic } from "./label-story-topic";
import { listNameCandidates, titleCase } from "./list-name-candidates";
import { keywordTitle } from "./name-by-keywords";
import { stripPublisherName } from "./strip-publisher-name";

export type TopicName = { title: string; summary: string | null; reason: LabelReason | null; check: NameCheck };

export async function suggestTopicName(input: {
  request: SuggestTopicNamesRequest;
  settings: TrackTopicsSettings["labels"];
  system: string;
  generate: Generate;
  signal: AbortSignal;
}): Promise<TopicName> {
  const { request, settings } = input;
  // The namer never reads a held-out cluster; the check still reads every cluster, the topic's member text.
  const readable = request.clusters.filter(cluster => !isHeldOut(cluster.key, settings.audit_share));
  const unnamed = { title: keywordTitle(request.keywords), summary: null, check: "keywords_only" as const };
  if (readable.length === 0) return { ...unnamed, reason: "not_labelled" };

  const headline = (story: { title: string; source_name: string }) => stripPublisherName(story.title, story.source_name);
  const headlines = readable.map(cluster => cluster.stories.map(headline));
  const neighbours = request.neighbours.map(neighbour => ({
    name: neighbour.name,
    headlines: neighbour.headlines.filter(row => !isHeldOut(row.key, settings.audit_share)).map(headline),
  }));
  const phrases = listNameCandidates({
    clusters: headlines, contrast: neighbours.flatMap(neighbour => neighbour.headlines),
    maxWords: settings.name_words, support: settings.word_support, limit: settings.phrases,
  });
  // A keyword weighed over every story could carry a held-out story's words to the namer.
  const unused = findsUnsupportedWords(clusterTexts(readable), settings.word_support);
  const keywords = request.keywords.filter(keyword => !unused(keyword)).slice(0, settings.keywords);

  const reply = await labelStoryTopic({
    phrases, keywords,
    headlines: headlines.slice(0, settings.headlines).map(cluster => cluster[0]!),
    sentences: request.sentences.filter(row => !isHeldOut(row.key, settings.audit_share))
      .slice(0, settings.sentences).map(row => row.sentence),
    neighbours: neighbours.map(neighbour => (
      { ...neighbour, headlines: neighbour.headlines.slice(0, settings.neighbour_headlines) })),
    settings, system: input.system, generate: input.generate, signal: input.signal,
  });
  const check = createNameCheck({ clusters: clusterTexts(request.clusters), taken: request.taken, settings });
  let reason: LabelReason = "unusable_reply";
  if (reply.title === null) reason = reply.reason;
  else {
    const result = check(reply.title);
    if (result === "passed") return { title: reply.title, summary: reply.summary, reason: null, check: "passed" };
    reason = result;
  }
  const fallback = [...phrases, ...keywords.map(titleCase)].find(phrase => check(phrase) === "passed");
  return fallback === undefined ? { ...unnamed, reason } : { title: fallback, summary: null, reason, check: "passed" };
}
