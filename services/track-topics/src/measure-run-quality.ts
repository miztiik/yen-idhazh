/** What topic-quality row does one scored map earn, its labelled replay included? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { buildTopicQualityRow } from "./build-topic-quality-row";
import type { QualitySettings } from "./declare-quality-settings";
import {
  LinkStorySetsRequestSchema, TRACK_TOPICS_VERSION,
  type LinkStorySetsRequest, type LinkStorySetsResponse, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { measureEventChains } from "./measure-event-chains";
import { readLabelledPairs } from "./read-labelled-pairs";
import { scoreLabelledPairs, type LabelledScores } from "./score-labelled-pairs";

export async function measureRunQuality(input: {
  root: string;
  map: TopicMap;
  settings: TrackTopicsSettings;
  quality: QualitySettings;
  date: string;
  runId: string;
  linkSets: (request: LinkStorySetsRequest) => Promise<LinkStorySetsResponse>;
  signal: AbortSignal;
}) {
  const { map, settings, quality, signal } = input;
  let labelled: LabelledScores | null = null;
  if (quality.labelled_pairs !== null) {
    try {
      const { sets, pairs } = await readLabelledPairs(input.root, quality.labelled_pairs);
      if (pairs.length > 0) {
        const linked = await input.linkSets(LinkStorySetsRequestSchema.parse({
          version: TRACK_TOPICS_VERSION, sets, compare: pairs.map(pair => [pair.a, pair.b]),
        }));
        labelled = scoreLabelledPairs({
          pairs, events: linked.events, similarity: linked.similarity,
          nearCopySimilarity: settings.quality.near_copy_similarity,
        });
      }
    } catch (error) {
      signal.throwIfAborted();
      // Only the error's code or name: a message could quote a labelled headline.
      const why = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : "unknown");
      writeLogLine(`::warning title=Topic quality::the labelled replay failed (${why})`);
    }
  }
  return buildTopicQualityRow({
    map, date: input.date, runId: input.runId, labelled,
    chains: measureEventChains(map, settings.events.join_window_hours),
  });
}
