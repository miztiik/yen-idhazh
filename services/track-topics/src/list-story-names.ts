/** Which specific names does one story state, in its headline and summary and its story facts? */
import type { StoryFacts } from "@idhazh/common-contracts";
import { extractArticleEventAnchors, isBroadBackdropName } from "../../cluster-stories/src/extract-event-anchors";
import { documentText } from "./read-story-document";
import { mergeNames, type Name } from "./count-shared-names";
import type { StoryNameRule } from "./declare-fact-settings";
import type { Story } from "./declare-topic-contracts";

const MAX_NAMES = 40;
const MAX_NAME_CHARS = 200;
const INITIAL_STOPWORDS = new Set(["of", "the", "jr", "sr"]);
// Hyphens, apostrophes, middle initials and particles stay inside one name ("Kim Jong-un", "Robert F. Kennedy").
const CAPITALISED_RUN = /(?:(?:al|el)-)?\p{Lu}[\p{L}\p{N}'\u2019-]*(?:[ \t]+(?:(?:of|de|da|del|van|der|von|al|bin|ibn)[ \t]+|\p{Lu}\.[ \t]*)*(?:(?:al|el)-)?\p{Lu}[\p{L}\p{N}'\u2019-]*)*/gu;

const unaccent = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "");

/** A written name as names compare: unaccented, lower case, without possessives, dots or a leading "the". */
export function normalizeName(text: string): string {
  return unaccent(text).toLowerCase().replace(/[\u2019]/g, "'").replace(/'s(?![\p{L}\p{N}])/gu, "")
    .replace(/_/g, " ").replace(/\./g, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/\s+/g, " ").replace(/^the /, "").slice(0, MAX_NAME_CHARS);
}

function initialsOf(phrase: string): string | null {
  const words = phrase.split(" ").filter(word => !INITIAL_STOPWORDS.has(word));
  return words.length >= 3 ? words.map(word => word[0]).join("") : null;
}

const within = (part: string, whole: string) => ` ${whole} `.includes(` ${part} `);

/** Each anchor token, gathered under the written run that holds it, so one person is one name. */
function anchorNames(story: Pick<Story, "title" | "summary" | "source_id" | "source_name">): Name[] {
  const anchors = extractArticleEventAnchors(story);
  // A possessive ends a name: "Trump's Senate" is two.
  const text = unaccent(documentText(story)).replace(/['\u2019]s\b/gu, ",");
  const written = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const runs = (text.match(CAPITALISED_RUN) ?? []).map(normalizeName).filter(run => run !== "")
    .sort((a, b) => b.split(" ").length - a.split(" ").length || a.localeCompare(b));
  const held = new Map<string, string[]>();
  for (const anchor of [...anchors.namedAnchors].sort()) {
    const token = normalizeName(anchor);
    if (token === "" || anchors.broadAnchors.has(anchor) || isBroadBackdropName(token)) continue;
    let run = runs.find(run => initialsOf(run) === token) ?? runs.find(run => within(token, run));
    // The extractor also makes initialisms of a span; one nobody wrote names nothing more.
    if (run === undefined && token.split(/[^\p{L}\p{N}]+/u).every(part => written.has(part))) run = token;
    if (run !== undefined) held.set(run, [...held.get(run) ?? [], token]);
  }
  return [...held].map(([run, tokens]) => {
    const words = run.split(" ").filter(word => tokens.some(token => within(word, token)));
    return [...new Set([words.length === 0 ? run : words.join(" "), ...tokens])];
  });
}

/** Named mentions that take part in the main action; one elsewhere in the article is background. */
function factNames(story: Pick<Story, "source_id" | "source_name">, facts: StoryFacts, rule: StoryNameRule): Name[] {
  const publisher = [story.source_id, story.source_name].map(normalizeName).filter(name => name !== "");
  const participants = rule.name_fields.flatMap(field => facts[field]).map(normalizeName);
  return facts.entities.filter(entity => rule.name_labels.includes(entity.label))
    .map(entity => normalizeName(entity.text))
    .filter(name => name.length > 1 && !isBroadBackdropName(name)
      && participants.some(participant => within(name, participant))
      && !publisher.some(own => within(name, own) || within(own, name)))
    .map(name => [name]);
}

export function listStoryNames(
  story: Pick<Story, "title" | "summary" | "source_id" | "source_name">,
  facts?: StoryFacts,
  rule?: StoryNameRule | null,
): string[][] {
  const stated = facts === undefined || !rule ? [] : factNames(story, facts, rule);
  return mergeNames([...anchorNames(story), ...stated]).slice(0, MAX_NAMES).map(name => name.slice(0, 20));
}
