/** What facts does one analysed article state? */
import nlp from "compromise";
import {
  MAX_STORY_FACT_CHARS, MAX_STORY_FACT_SENTENCE_CHARS, STORY_FACTS_VERSION, StoryEntitySchema, StoryFactsSchema,
} from "@idhazh/common-contracts";
import type { StoryEntity, StoryFacts } from "@idhazh/common-contracts";
import type { DigestMention } from "./analyze-digest-article";
import { chooseMainAction } from "./choose-main-action";
import { fingerprintStoryText } from "./fingerprint-story-text";
import { readActionFrames, readParseTree } from "./read-action-frames";
import type { ActionFrame, ParseTree } from "./read-action-frames";
import type { StoryFactRules } from "./read-story-facts-settings";
import type { StoryToken } from "./request-story-parse";
import { resolveStoryDate } from "./resolve-story-date";

export type AnalysedStory = {
  item_id: string;
  title: string | null;
  /** The article's prose, one block a line; every mention and token is cut from it. */
  text: string;
  /** The names the text-analysis service found in `text`. */
  mentions: DigestMention[];
  /** The parse of `text`; absent when it did not answer, and the story then states no action. */
  tokens?: StoryToken[];
  /** The prose of the whole sanitized article the job holds, which the fingerprint covers. */
  sourceText: string;
  published_at: string | null;
  truncated: boolean;
};

type Action = Pick<StoryFacts, "who" | "did" | "whom" | "where" | "when_from" | "when_to" | "when_precision"
  | "negated" | "planned" | "evidence_sentence">;

const NO_ACTION: Action = {
  who: [], did: null, whom: [], where: [], when_from: null, when_to: null, when_precision: null,
  negated: null, planned: null, evidence_sentence: null,
};
const RELATIVE_PRONOUNS = ["that", "which", "who"];
// spaCy's labels for a clause that describes a noun, as "founded in 1998" describes a company.
const NOUN_CLAUSES = ["relcl", "acl"];

const named = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string =>
  value !== undefined && value.length > 0 && value.length <= MAX_STORY_FACT_CHARS))];

/** Each headline word and its base verb form, so "acquires" finds "acquire" in the body. */
function headlineWords(title: string | null): Set<string> {
  const words = title?.toLowerCase().match(/\p{L}[\p{L}\p{N}]*/gu) ?? [];
  return new Set(words.flatMap(word => {
    const doc = nlp(word);
    doc.tag("Verb");
    const base = doc.verbs().toInfinitive().text("normal");
    return base ? [word, base] : [word];
  }));
}

function readEntities(codepoints: readonly string[], mentions: readonly DigestMention[]): StoryEntity[] {
  const entities = new Map<string, StoryEntity>();
  for (const mention of mentions) {
    const entity = StoryEntitySchema.safeParse({
      text: codepoints.slice(mention.start_char, mention.end_char).join("").replace(/\s+/gu, " ").trim(),
      label: mention.label,
    });
    if (entity.success) entities.set(`${entity.data.label} ${entity.data.text}`, entity.data);
  }
  return [...entities.values()];
}

/** The main action of a parsed article, or no action when its verbs state none. */
function readMainAction(story: AnalysedStory, tokens: StoryToken[], codepoints: readonly string[],
  rules: StoryFactRules): Action {
  // The parser can run a sentence across blocks, as from a heading into a paragraph: nothing attaches across one.
  let lines = 0;
  const blockAt = codepoints.map(character => character === "\n" ? lines++ : lines);
  const blockOf = (token: StoryToken) => blockAt[token.start_char];
  const attached = tokens.map(token => token.head_index === null || blockOf(tokens[token.head_index]!) === blockOf(token)
    ? token : { ...token, head_index: null });
  const tree = readParseTree(attached, codepoints, rules);
  const frames = readActionFrames(tree, rules);
  const frame = chooseMainAction({ frames, tree, headline: headlineWords(story.title), rules });
  if (frame === undefined) return NO_ACTION;

  const verb = tree.tokens[frame.verb]!;
  const sentence = tree.tokens.filter(token =>
    token.sentence_index === verb.sentence_index && blockOf(token) === blockOf(verb));
  const start = sentence[0]!.start_char;
  const end = sentence.at(-1)!.end_char;
  const mentions = story.mentions.filter(mention => mention.start_char >= start && mention.end_char <= end);
  const spell = (mention: DigestMention) => tree.slice(mention.start_char, mention.end_char).replace(/\s+/gu, " ").trim();
  const prt = tree.childrenBy(frame.verb, ["prt"]).map(tree.word);
  const lemma = tree.lemma(frame.verb);
  const base = /^\p{L}[\p{L}'-]{0,63}$/u.test(lemma) ? lemma : tree.word(frame.verb);
  const period = story.published_at === null ? null
    : readPeriod(tree, frame, mentions.filter(mention => rules.relation.time_entity_labels.includes(mention.label)),
      story.published_at, rules);
  return {
    who: named(frame.actors.map(head => nameArgument(tree, frame, head, mentions, rules))),
    did: [base, ...prt].join(" "),
    whom: named(frame.objects.map(head => nameArgument(tree, frame, head, mentions, rules))),
    where: named(mentions.filter(mention => rules.relation.place_entity_labels.includes(mention.label)).map(spell)),
    when_from: period?.from ?? null,
    when_to: period?.to ?? null,
    when_precision: period?.precision ?? null,
    negated: frame.negated,
    planned: frame.planned,
    evidence_sentence: tree.slice(start, end).replace(/\s+/gu, " ").trim().slice(0, MAX_STORY_FACT_SENTENCE_CHARS),
  };
}

/** An argument's words; a pronoun is named only where the grammar says what it stands for. */
function nameArgument(tree: ParseTree, frame: ActionFrame, head: number, mentions: readonly DigestMention[],
  rules: StoryFactRules): string | undefined {
  if (tree.listed(rules.negating_words, head)) return undefined;
  if (tree.pos(head) !== "PRON") return tree.phrase(head);
  for (const verb of [frame.verb, ...frame.chain]) {
    const governor = tree.head(verb);
    if (governor === undefined) continue;
    // "Acme, which bought Globex": the relative pronoun stands for the noun its clause describes.
    if (RELATIVE_PRONOUNS.includes(tree.word(head)) && tree.dep(verb) === "relcl") return tree.phrase(governor);
    // "Acme said it will": "it" names the organization that said so.
    if (tree.word(head) === "it" && tree.dep(verb) === "ccomp") {
      const speaker = tree.childrenBy(governor, rules.relation.actor_dependencies).find(subject => mentions.some(
        mention => rules.self_naming_labels.includes(mention.label)
          && mention.start_char <= tree.tokens[subject]!.start_char && mention.end_char >= tree.tokens[subject]!.end_char,
      ));
      if (speaker !== undefined) return tree.phrase(speaker);
    }
  }
  return undefined;
}

/**
 * The period the action happened or is due: a date its own verbs govern, then for a reported action the date of the
 * report, then another date in the same sentence, nearest first. That last one is never from a clause describing a
 * noun, and for a plan only from under the action: the day a plan was announced is not the day it is due.
 */
function readPeriod(tree: ParseTree, frame: ActionFrame, dates: readonly DigestMention[], publishedAt: string,
  rules: StoryFactRules) {
  const clause = [frame.verb, ...frame.chain];
  const governing = dates.map(mention => {
    const head = tree.spanHead(mention);
    let at = head;
    for (let step = 0; at !== undefined && step < tree.tokens.length; step++) {
      at = tree.head(at);
      if (at !== undefined && tree.isVerb(at)) break;
    }
    return { mention, head, verb: at };
  }).filter(({ head }) => {
    const above = head === undefined ? undefined : tree.head(head);
    return above === undefined || !tree.listed(rules.bounding_words, above);
  });
  const own = governing.filter(({ verb }) => verb !== undefined && clause.includes(verb));
  const reported = frame.planned ? [] : governing.filter(({ verb }) => verb === undefined
    || tree.listed(rules.speech_verbs, verb) || tree.childrenBy(verb, ["ccomp"]).length > 0);
  const sentenceWide = (verb: number) => {
    for (let at: number | undefined = verb, step = 0; at !== undefined && step < tree.tokens.length; step++) {
      if (clause.includes(at)) return true;
      if (NOUN_CLAUSES.includes(tree.dep(at))) return false;
      at = tree.head(at);
    }
    return !frame.planned;
  };
  const other = governing
    .filter(date => !own.includes(date) && !reported.includes(date) && date.verb !== undefined && sentenceWide(date.verb))
    .sort((left, right) => Math.abs((left.head ?? 0) - frame.verb) - Math.abs((right.head ?? 0) - frame.verb));
  for (const { mention, verb } of [...own, ...reported, ...other]) {
    const period = resolveStoryDate(tree.slice(mention.start_char, mention.end_char), publishedAt, frame.planned,
      verb !== undefined && tree.present(verb));
    if (period !== null) return period;
  }
  return null;
}

/** An article whose parse did not answer states its names and fingerprint, and no action. */
export function extractStoryFacts(story: AnalysedStory, rules: StoryFactRules): StoryFacts {
  const codepoints = Array.from(story.text);
  const fingerprint = fingerprintStoryText(story.sourceText, rules.fingerprint);
  return StoryFactsSchema.parse({
    version: STORY_FACTS_VERSION,
    story_key: story.item_id,
    entities: readEntities(codepoints, story.mentions),
    ...(story.tokens === undefined ? NO_ACTION : readMainAction(story, story.tokens, codepoints, rules)),
    text_fingerprint: fingerprint,
    fingerprint_complete: fingerprint !== null && !story.truncated,
  });
}
