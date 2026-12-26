/** Which topic-quality ledger row records one run's map, event chains and labelled scores? */
import { TopicQualityRowContract, type TopicQualityRow } from "@idhazh/common-contracts";
import { MeasureIdSchema, type TopicMap } from "./declare-topic-contracts";
import type { EventChains } from "./measure-event-chains";
import { UNSCORED, type LabelledScores } from "./score-labelled-pairs";

export function buildTopicQualityRow(input: {
  map: TopicMap;
  date: string;
  runId: string;
  chains: EventChains;
  labelled: LabelledScores | null;
}): TopicQualityRow {
  const { map, date, chains, labelled } = input;
  const measured = new Map(map.quality.map(measure => [measure.id, measure.value]));
  const { metrics, recipe } = map;
  return TopicQualityRowContract.schema.parse({
    date,
    run_id: `${date}-${input.runId}`,
    window_from: map.window.from,
    window_to: map.window.to,
    fit_reason: map.fit_reason,
    fitted_on: map.fitted_on,
    settings_version: recipe.settings_version,
    encoder_preset_sha256: recipe.preset_sha256,
    stories: metrics.stories,
    story_groups: metrics.story_groups,
    topics: metrics.topics,
    events: metrics.events,
    multi_report_events: metrics.multi_report_events,
    ...Object.fromEntries(MeasureIdSchema.options.map(id => [id, measured.get(id) ?? null])),
    near_copy_pairs: metrics.near_copy_pairs,
    related_pairs: metrics.related_pairs,
    ...chains,
    ...(labelled ?? UNSCORED),
  });
}
