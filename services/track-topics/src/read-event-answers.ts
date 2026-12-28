/** Which who, what, whom, where, when, why and how answers does the view show for one event? */
import type { ViewEvent } from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { EventExplanation } from "./declare-topic-contracts";
import type { EventFacts, FactValue } from "./declare-view-facts";
import { clipText } from "./name-view-records";

const ANSWER_CHARS = 600;
const SOURCES_SHOWN = 3;
const UNKNOWN = "unknown";
const STATED = ["who", "what", "whom", "where", "when"] as const;
const REASONED = ["why", "how"] as const;

type SourceOf = (storyId: string) => string | undefined;

/** The publishers behind one value, so two values that disagree show who states each. */
function sourcesOf(ids: readonly string[], sourceOf: SourceOf): string {
  const named = ids.flatMap(id => sourceOf(id) ?? []);
  const shown = [...new Set(named)].slice(0, SOURCES_SHOWN);
  const rest = ids.length - named.filter(name => shown.includes(name)).length;
  if (shown.length === 0) return `${rest} ${rest === 1 ? "report" : "reports"}`;
  return rest === 0 ? shown.join(", ") : `${shown.join(", ")} and ${rest} more`;
}

function statedText(values: readonly FactValue[], sourceOf: SourceOf): string {
  if (values.length === 0) return UNKNOWN;
  if (values.length === 1) return values[0]!.value;
  return values.map(({ value, story_ids }) => `${value} (${sourcesOf(story_ids, sourceOf)})`).join("; ");
}

export function readEventAnswers(input: {
  /** Undefined when the run kept no record of this event. */
  facts: EventFacts | undefined;
  /** Undefined for an event this run's map does not hold, which keeps the why and how the last view had. */
  explanation: EventExplanation | null | undefined;
  previous: ViewEvent["five_w1h"];
  sourceOf: SourceOf;
}): ViewEvent["five_w1h"] {
  const { facts, explanation, previous, sourceOf } = input;
  const stated = STATED.map(ask => ({ ask, text: statedText(facts?.[ask] ?? [], sourceOf) }));
  const reasoned = REASONED.map(ask => ({
    ask,
    text: (explanation === undefined ? previous.find(answer => answer.ask === ask)?.text : explanation?.[ask]) ?? UNKNOWN,
  }));
  return [...stated, ...reasoned].map(({ ask, text }) => ({ ask, text: clipText(text, ANSWER_CHARS) }));
}
