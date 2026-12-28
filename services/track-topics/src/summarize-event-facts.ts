/** What do an event's reports state about who did what to whom, where and when, and where do they disagree? */
import type { VectorClient } from "./call-vector-api";
import { cleanLine } from "./clean-model-line";
import { normalizeName } from "./compare-written-names";
import { storiesOfEvent, type TopicTree } from "./declare-topic-tree";
import { StoryRowSchema } from "./declare-tree-records";
import type { EventFacts, FactValue } from "./declare-view-facts";
import type { KeptStoryFacts } from "./keep-story-facts";

/** One distinct contribution of an event, with what its digest run read in its article; null when nothing came. */
export type Contribution = { story_id: string; facts: KeptStoryFacts | null };

type Statement = { story_id: string; value: string };

/** A name among a report's entities, with its label and the key names compare by. */
type Mention = Statement & { key: string; label: string };

const MAX_VALUE_CHARS = 200;
const SIX_DAYS_MS = 6 * 86_400_000;

const tidy = (raw: string) => cleanLine(raw).slice(0, MAX_VALUE_CHARS).trim();

function actionOf({ did, negated, planned }: KeptStoryFacts): string | null {
  return did === null ? null : `${negated ? "not " : ""}${did}${planned ? " (planned)" : ""}`;
}

const span = (from: string, to: string) => from === to ? from : `${from} to ${to}`;

/** The period in UTC days, written no finer than the report stated it. */
function periodOf({ when_from: from, when_to: to, when_precision: precision }: KeptStoryFacts): string | null {
  if (from === null || to === null) return null;
  if (precision === "year") return span(from.slice(0, 4), to.slice(0, 4));
  if (precision === "month") return span(from.slice(0, 7), to.slice(0, 7));
  if (precision === "week" && Date.parse(to) - Date.parse(from) === SIX_DAYS_MS) return `week of ${from}`;
  return span(from, to);
}

/** Each distinct value with the reports stating it, both in the order first stated. */
function groupValues(statements: readonly Statement[]): FactValue[] {
  const held = new Map<string, Set<string>>();
  for (const { story_id, value } of statements) held.set(value, (held.get(value) ?? new Set()).add(story_id));
  return [...held].map(([value, ids]) => ({ value, story_ids: [...ids] }));
}

/**
 * Which full name a person's short name stands for, as "Trump" for "Donald Trump": only when one full name in the
 * event ends with it, so "Kim" beside "Kim Jong Un" and "Kim Yo Jong" stays itself. A name that any report labels
 * as something else is not a person's.
 */
function foldShortNames(mentions: readonly Mention[]): Map<string, string> {
  const others = new Set(mentions.filter(one => one.label !== "PERSON").map(one => one.key));
  const people = [...new Set(mentions.map(one => one.key))].filter(key => !others.has(key));
  const ends = (whole: string, part: string) => whole.endsWith(` ${part}`);
  // A name that a longer one ends with is a short form too, not another person.
  const full = people.filter(key => !people.some(other => ends(other, key)));
  return new Map(people.flatMap(key => {
    const [only, ...more] = full.filter(name => ends(name, key));
    return only === undefined || more.length > 0 ? [] : [[key, only] as const];
  }));
}

/** Names compare exactly, so "Sudan" and "South Sudan" stay two, apart from the people `folds` brings together. */
function groupNames(
  statements: readonly Statement[], folds: ReadonlyMap<string, string>, mentions: readonly Mention[],
): FactValue[] {
  const groups = new Map<string, Statement[]>();
  for (const statement of statements) {
    const own = normalizeName(statement.value);
    if (own === "") continue;
    const key = folds.get(own) ?? own;
    groups.set(key, [...groups.get(key) ?? [], statement]);
  }
  return [...groups].map(([key, held]) => {
    // A full name can be one that only a report's text holds, not its main action.
    const written = held.filter(one => normalizeName(one.value) === key);
    const [most] = groupValues(written.length > 0 ? written : mentions.filter(one => one.key === key))
      .sort((a, b) => b.story_ids.length - a.story_ids.length || b.value.length - a.value.length);
    return { value: most!.value, story_ids: [...new Set(held.map(one => one.story_id))] };
  });
}

/** `contributions` come oldest first, so of two values as often stated the earlier leads. */
export function summarizeEventFacts(eventId: string, contributions: readonly Contribution[]): EventFacts {
  const order = new Map(contributions.map((one, at) => [one.story_id, at]));
  const stated = (read: (facts: KeptStoryFacts) => readonly (string | null)[]): Statement[] =>
    contributions.flatMap(({ story_id, facts }) => facts === null ? [] : read(facts).flatMap(raw => {
      const value = raw === null ? "" : tidy(raw);
      return value === "" ? [] : [{ story_id, value }];
    }));
  const mentions = contributions.flatMap(({ story_id, facts }) => (facts?.entities ?? []).flatMap(({ text, label }) => {
    const value = tidy(text);
    return value === "" ? [] : [{ story_id, value, label, key: normalizeName(value) }];
  }));
  const folds = foldShortNames(mentions);
  const ranked = (values: FactValue[]) => values.sort((a, b) =>
    b.story_ids.length - a.story_ids.length || order.get(a.story_ids[0]!)! - order.get(b.story_ids[0]!)!);
  return {
    event_id: eventId,
    who: ranked(groupNames(stated(facts => facts.who), folds, mentions)),
    what: ranked(groupValues(stated(facts => [actionOf(facts)]))),
    whom: ranked(groupNames(stated(facts => facts.whom), folds, mentions)),
    // A place never folds: a shorter name is often another place.
    where: ranked(groupNames(stated(facts => facts.where), new Map(), mentions)),
    when: ranked(groupValues(stated(facts => [periodOf(facts)]))),
  };
}

/** The record of every event with two or more reports, read from the story rows the open store holds. */
export async function readEventFacts(tree: TopicTree, vectors: Pick<VectorClient, "read">): Promise<EventFacts[]> {
  const events = [...tree.events.keys()].sort().flatMap(eventId => {
    const stories = storiesOfEvent(tree, eventId);
    return stories.length < 2 ? [] : [{ eventId, contributing: stories.filter(story => story.contributes) }];
  });
  const rows = await vectors.read("stories", events.flatMap(event => event.contributing.map(story => story.id)));
  const facts = new Map(rows.map(row => {
    const { story_id, facts } = StoryRowSchema.parse(row);
    return [story_id, facts] as const;
  }));
  return events.map(({ eventId, contributing }) => summarizeEventFacts(eventId,
    contributing.map(story => ({ story_id: story.id, facts: facts.get(story.id) ?? null }))));
}
