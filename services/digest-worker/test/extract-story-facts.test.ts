import { expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { STORY_FACTS_FILENAME, StoryFactsSchema } from "@idhazh/common-contracts";
import { readDigestTextAnalysisResponse, readDigestTextAnalysisSettings } from "../src/analyze-digest-article";
import { extractStoryFacts } from "../src/extract-story-facts";
import { openShardStoryFacts } from "../src/file-story-facts";
import { fingerprintStoryText } from "../src/fingerprint-story-text";
import { readStoryFactRules } from "../src/read-story-facts-settings";
import { readStoryParse } from "../src/request-story-parse";
import { resolveStoryDate } from "../src/resolve-story-date";

const REPOSITORY = resolve(import.meta.dir, "../../..");
const rules = await readStoryFactRules(REPOSITORY, "en");
const PUBLISHED = "2026-12-15T10:30:00Z"; // a Tuesday

/** One sentence: tokens as "surface lemma POS dependency head [morphology]". */
type Sentence = { tokens: string[] };

/** The service's two replies for these sentences: the analysis, then the parse the story facts ask for. */
function recorded(sentences: Sentence[], entities: [string, string][]) {
  let text = "";
  const tokens: Record<string, unknown>[] = [];
  const sentenceRows: Record<string, unknown>[] = [];
  for (const [sentence_index, sentence] of sentences.entries()) {
    if (text) text += " ";
    const from = text.length;
    for (const [index, spec] of sentence.tokens.entries()) {
      const [surface, lemma, part_of_speech, dependency, head, morphology] = spec.split(" ");
      if (index > 0 && part_of_speech !== "PUNCT") text += " ";
      const start_char = text.length;
      text += surface;
      tokens.push({
        text: surface, start_char, end_char: text.length, sentence_index, lemma, part_of_speech, dependency,
        head_index: tokens.length - index + Number(head), morphology: morphology ?? null,
      });
    }
    sentenceRows.push({ text: text.slice(from), start_char: from, end_char: text.length, sentence_index });
  }
  let cursor = 0;
  const mentions = entities.map(([surface, label]) => {
    const start_char = text.indexOf(surface, cursor);
    cursor = start_char + surface.length;
    return { text: surface, start_char, end_char: cursor, sentence_index: 0, label };
  });
  return {
    text,
    reply: { features: [
      { feature: "entities", status: "complete", data: { mentions } },
      { feature: "sentences", status: "complete", data: { sentences: sentenceRows } },
    ] },
    parseReply: { features: [{ feature: "linguistic_tokens", status: "complete", data: { tokens } }] },
  };
}

function factsFor(title: string | null, article: ReturnType<typeof recorded>, truncated = false) {
  return extractStoryFacts({
    item_id: "article-0123456789abcdef", title, text: article.text, sourceText: article.text,
    published_at: PUBLISHED, truncated,
    analysis: readDigestTextAnalysisResponse(article.text, article.reply, 1, 200),
    tokens: readStoryParse(article.text, article.parseReply),
  }, rules);
}

test("an active sentence states who did what to whom, when, and keeps each entity's label", () => {
  const facts = factsFor("Acme acquires Globex", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "acquired acquire VERB ROOT 1", "Globex Globex PROPN dobj 1",
      "yesterday yesterday NOUN npadvmod 1", ". . PUNCT punct 1"],
  }], [["Acme", "ORG"], ["Globex", "ORG"], ["yesterday", "DATE"]]));
  expect(facts).toMatchObject({
    story_key: "article-0123456789abcdef",
    entities: [{ text: "Acme", label: "ORG" }, { text: "Globex", label: "ORG" }, { text: "yesterday", label: "DATE" }],
    who: ["Acme"], did: "acquire", whom: ["Globex"], where: [], negated: false, planned: false,
    when_from: "2026-12-14", when_to: "2026-12-14", when_precision: "day",
    evidence_sentence: "Acme acquired Globex yesterday.", fingerprint_complete: true,
  });
});

test("passive sentences name the agent as who and the passive subject as whom, even without an agent", () => {
  expect(factsFor("Globex acquired", recorded([{
    tokens: ["Globex Globex PROPN nsubjpass 2", "was be AUX auxpass 2", "acquired acquire VERB ROOT 2",
      "by by ADP agent 2", "Acme Acme PROPN pobj 3", ". . PUNCT punct 2"],
  }], [["Globex", "ORG"], ["Acme", "ORG"]]))).toMatchObject({ who: ["Acme"], did: "acquire", whom: ["Globex"] });

  expect(factsFor("Police say three arrested", recorded([{
    tokens: ["Three three NUM nummod 1", "people people NOUN nsubjpass 3", "were be AUX auxpass 3",
      "arrested arrest VERB ROOT 3", "in in ADP prep 3", "London London PROPN pobj 4", ". . PUNCT punct 3"],
  }], [["Three", "CARDINAL"], ["London", "GPE"]]))).toMatchObject({
    who: [], did: "arrest", whom: ["Three people"], where: ["London"], planned: false,
  });
});

test("negation comes from the parse, from 'no' and from a verb that refuses", () => {
  expect(factsFor("Acme will not acquire Globex", recorded([{
    tokens: ["Acme Acme PROPN nsubj 3", "did do AUX aux 3", "not not PART neg 3", "acquire acquire VERB ROOT 3",
      "Globex Globex PROPN dobj 3", ". . PUNCT punct 3"],
  }], []))).toMatchObject({ did: "acquire", negated: true, planned: false });

  expect(factsFor("Acme offer", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "made make VERB ROOT 1", "no no DET det 3", "offer offer NOUN dobj 1",
      "for for ADP prep 3", "Globex Globex PROPN pobj 4", ". . PUNCT punct 1"],
  }], []))).toMatchObject({ did: "make", whom: ["offer for Globex"], negated: true });

  expect(factsFor("Acme drops Globex bid", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "failed fail VERB ROOT 1", "to to PART aux 3", "buy buy VERB xcomp 1",
      "Globex Globex PROPN dobj 3", ". . PUNCT punct 1"],
  }], []))).toMatchObject({ who: ["Acme"], did: "buy", whom: ["Globex"], negated: true, planned: false });

  expect(factsFor("Acme denies job cuts", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "denied deny VERB ROOT 1", "it it PRON nsubj 4", "will will AUX aux 4",
      "cut cut VERB ccomp 1", "jobs job NOUN dobj 4", ". . PUNCT punct 1"],
  }], [["Acme", "ORG"]]))).toMatchObject({ who: ["Acme"], did: "cut", whom: ["jobs"], negated: true, planned: true });
});

test("a plan is read from 'will', from a plan verb and through a passive 'expected to'", () => {
  expect(factsFor("Acme opens Berlin plant", recorded([{
    tokens: ["Acme Acme PROPN nsubj 2", "will will AUX aux 2", "open open VERB ROOT 2", "a a DET det 4",
      "plant plant NOUN dobj 2", "in in ADP prep 2", "Berlin Berlin PROPN pobj 5", "in in ADP prep 2",
      "March March PROPN pobj 7", ". . PUNCT punct 2"],
  }], [["Acme", "ORG"], ["Berlin", "GPE"], ["March", "DATE"]]))).toMatchObject({
    who: ["Acme"], did: "open", whom: ["a plant"], where: ["Berlin"], planned: true, negated: false,
    when_from: "2027-03-01", when_to: "2027-03-31", when_precision: "month",
  });

  expect(factsFor("Acme to buy Globex", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "plans plan VERB ROOT 1", "to to PART aux 3", "buy buy VERB xcomp 1",
      "Globex Globex PROPN dobj 3", ". . PUNCT punct 1"],
  }], []))).toMatchObject({ who: ["Acme"], did: "buy", whom: ["Globex"], planned: true, negated: false });

  expect(factsFor("Acme deal for Globex", recorded([{
    tokens: ["Globex Globex PROPN nsubjpass 2", "is be AUX auxpass 2", "expected expect VERB ROOT 2",
      "to to PART aux 5", "be be AUX auxpass 5", "acquired acquire VERB xcomp 2", "by by ADP agent 5",
      "Acme Acme PROPN pobj 6", ". . PUNCT punct 2"],
  }], []))).toMatchObject({ who: ["Acme"], did: "acquire", whom: ["Globex"], planned: true });
});

test("the headline verb picks the main action past the lead, and a report's date is not the plan's date", () => {
  const article = recorded([{
    tokens: ["Shares share NOUN nsubj 3", "of of ADP prep 0", "Initech Initech PROPN pobj 1",
      "rose rise VERB ROOT 3", "on on ADP prep 3", "Monday Monday PROPN pobj 4", ". . PUNCT punct 3"],
  }, {
    tokens: ["Acme Acme PROPN nsubj 1", "said say VERB ROOT 1", "on on ADP prep 1", "Tuesday Tuesday PROPN pobj 2",
      "it it PRON nsubj 6", "will will AUX aux 6", "buy buy VERB ccomp 1", "Globex Globex PROPN dobj 6",
      "in in ADP prep 6", "June June PROPN pobj 8", ". . PUNCT punct 1"],
  }], [["Initech", "ORG"], ["Monday", "DATE"], ["Acme", "ORG"], ["Tuesday", "DATE"], ["Globex", "ORG"],
    ["June", "DATE"]]);
  expect(factsFor("Acme to buy Globex", article)).toMatchObject({
    who: ["Acme"], did: "buy", whom: ["Globex"], planned: true,
    when_from: "2027-06-01", when_to: "2027-06-30", when_precision: "month",
    evidence_sentence: "Acme said on Tuesday it will buy Globex in June.",
  });
  expect(factsFor("Initech shares rise", article)).toMatchObject({ did: "rise", when_from: "2026-12-14" });
  // The headline verb only announces, so the clause it announces is the action and Monday dates the announcement.
  expect(factsFor("Acme announces layoffs", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "announced announce VERB ROOT 1", "Monday Monday PROPN npadvmod 1",
      "it it PRON nsubj 5", "will will AUX aux 5", "cut cut VERB ccomp 1", "500 500 NUM nummod 7",
      "jobs job NOUN dobj 5", ". . PUNCT punct 1"],
  }], [["Acme", "ORG"], ["Monday", "DATE"], ["500", "CARDINAL"]]))).toMatchObject({
    who: ["Acme"], did: "cut", whom: ["500 jobs"], planned: true, when_from: null,
  });
  expect(factsFor("Acme adds jobs", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "rose rise VERB ROOT 1", ". . PUNCT punct 1"],
  }, {
    tokens: ["It it PRON nsubj 1", "added add VERB ROOT 1", "jobs job NOUN dobj 1", ". . PUNCT punct 1"],
  }], []))).toMatchObject({ did: "add", whom: ["jobs"], who: [] });
});

test("a date phrase that names no day, week, month or year stays unknown", () => {
  expect(factsFor("Acme buys Globex", recorded([{
    tokens: ["Acme Acme PROPN nsubj 1", "bought buy VERB ROOT 1", "Globex Globex PROPN dobj 1", "in in ADP prep 1",
      "the the DET det 6", "golden golden ADJ amod 6", "age age NOUN pobj 3", ". . PUNCT punct 1"],
  }], [["the golden age", "DATE"]]))).toMatchObject({
    did: "buy", when_from: null, when_to: null, when_precision: null,
  });
  for (const phrase of ["the past five years", "Q3", "recently", "the day after", "within 30 days", "a year earlier",
    "the 12 months to March", "March quarter", "every Tuesday", "3pm"]) {
    expect(resolveStoryDate(phrase, PUBLISHED, false)).toBeNull();
  }
});

test("relative dates resolve against publication, on the side the action looks to", () => {
  const day = (from: string) => ({ from, to: from, precision: "day" as const });
  expect(resolveStoryDate("Tuesday", PUBLISHED, false)).toEqual(day("2026-12-15"));
  expect(resolveStoryDate("Friday", PUBLISHED, false)).toEqual(day("2026-12-11"));
  expect(resolveStoryDate("Friday", PUBLISHED, true)).toEqual(day("2026-12-18"));
  expect(resolveStoryDate("Dec. 24", PUBLISHED, false)).toEqual(day("2025-12-24"));
  expect(resolveStoryDate("last week", PUBLISHED, false))
    .toEqual({ from: "2026-12-07", to: "2026-12-13", precision: "week" });
  expect(resolveStoryDate("this week", PUBLISHED, false))
    .toEqual({ from: "2026-12-14", to: "2026-12-20", precision: "week" });
  expect(resolveStoryDate("the weekend", PUBLISHED, false))
    .toEqual({ from: "2026-12-12", to: "2026-12-13", precision: "day" });
  expect(resolveStoryDate("next month", PUBLISHED, true))
    .toEqual({ from: "2027-01-01", to: "2027-01-31", precision: "month" });
  expect(resolveStoryDate("last year", PUBLISHED, false))
    .toEqual({ from: "2025-01-01", to: "2025-12-31", precision: "year" });
});

const days = (from: string, to = from) => ({ from, to, precision: "day" as const });

test("'may have' reports a past guess and is no plan, while 'will have' still looks ahead", () => {
  const perfect = (modal: string) => factsFor("Acme buys Globex", recorded([{
    tokens: ["Acme Acme PROPN nsubj 3", `${modal} ${modal} AUX aux 3`, "have have AUX aux 3",
      "bought buy VERB ROOT 3", "Globex Globex PROPN dobj 3", ". . PUNCT punct 3"],
  }], []));
  for (const modal of ["may", "might", "could", "would"]) {
    expect(perfect(modal)).toMatchObject({ did: "buy", planned: false });
  }
  expect(perfect("will")).toMatchObject({ did: "buy", planned: true });
});

test("'this Monday' and 'this weekend' keep to the action's side, and a range's end moves with its start", () => {
  expect(resolveStoryDate("this Monday", PUBLISHED, false)).toEqual(days("2026-12-14"));
  expect(resolveStoryDate("this Friday", PUBLISHED, true)).toEqual(days("2026-12-18"));
  expect(resolveStoryDate("this coming Monday", PUBLISHED, false)).toEqual(days("2026-12-21"));
  expect(resolveStoryDate("this weekend", "2026-12-20T10:00:00Z", false)).toEqual(days("2026-12-19", "2026-12-20"));
  expect(resolveStoryDate("Thursday to Friday", PUBLISHED, false)).toEqual(days("2026-12-10", "2026-12-11"));
  expect(resolveStoryDate("Friday through Sunday", "2026-12-14T08:00:00Z", true))
    .toEqual(days("2026-12-18", "2026-12-20"));
  const heard = (verb: string, lemma: string, morphology: string) => factsFor("Court hears the case", recorded([{
    tokens: ["The the DET det 1", "court court NOUN nsubj 2", `${verb} ${lemma} VERB ROOT 2 ${morphology}`,
      "the the DET det 4", "case case NOUN dobj 2", "this this DET det 6", "Friday Friday PROPN npadvmod 2",
      ". . PUNCT punct 2"],
  }], [["this Friday", "DATE"]]));
  // A present-tense verb names a day still to come; a past one looks back.
  expect(heard("hears", "hear", "Tense=Pres|VerbForm=Fin")).toMatchObject({ when_from: "2026-12-18" });
  expect(heard("heard", "hear", "Tense=Past|VerbForm=Fin")).toMatchObject({ when_from: "2026-12-11" });
});

test("only a bare weekend is the publication's weekend; another takes the date it names, or none", () => {
  expect(resolveStoryDate("over the weekend", PUBLISHED, false)).toEqual(days("2026-12-12", "2026-12-13"));
  expect(resolveStoryDate("last weekend", PUBLISHED, false)).toEqual(days("2026-12-12", "2026-12-13"));
  expect(resolveStoryDate("the coming weekend", PUBLISHED, false)).toEqual(days("2026-12-19", "2026-12-20"));
  expect(resolveStoryDate("the weekend of March 3", PUBLISHED, false)).toEqual(days("2026-03-03"));
  expect(resolveStoryDate("the first weekend of June", PUBLISHED, false))
    .toEqual({ from: "2026-06-01", to: "2026-06-30", precision: "month" });
  expect(resolveStoryDate("Labor Day weekend", PUBLISHED, false)).toBeNull();
  expect(resolveStoryDate("weekends", PUBLISHED, false)).toBeNull();
});

test("two copies of one text share a fingerprint, and a cut text is marked partial", () => {
  const text = "Acme said on Tuesday that it would buy Globex for two billion dollars, ending a long contest.";
  const copy = "ACME said on Tuesday that it would buy Globex for two billion dollars - ending a long contest";
  const settings = rules.fingerprint;
  const signature = fingerprintStoryText(text, settings)!;
  expect(signature.recipe).toBe("minhash-v1-w5-h128-s1");
  expect(signature.signature).toHaveLength(128);
  expect(fingerprintStoryText(copy, settings)).toEqual(signature);
  expect(fingerprintStoryText(`${text} Rivals said nothing.`, settings)).not.toEqual(signature);
  expect(fingerprintStoryText(" ... ", settings)).toBeNull();

  const cut = factsFor("Acme buys Globex", recorded([{ tokens: ["Acme Acme PROPN ROOT 0"] }], []), true);
  expect(cut).toMatchObject({ fingerprint_complete: false, did: null, negated: null, evidence_sentence: null });
});

test("facts are absent without entity evidence and state no action without a parse", () => {
  const article = recorded([{ tokens: ["Acme Acme PROPN ROOT 0"] }], [["Acme", "ORG"]]);
  const answered = readDigestTextAnalysisResponse(article.text, article.reply, 1, 200);
  const story = {
    item_id: "article-0123456789abcdef", title: null, text: article.text, sourceText: article.text,
    published_at: PUBLISHED, truncated: false,
  };
  expect(extractStoryFacts({ ...story, analysis: { ...answered, outcome: "unreachable" } }, rules)).toBeNull();
  expect(extractStoryFacts({ ...story, analysis: answered }, rules)).toMatchObject({
    entities: [{ text: "Acme", label: "ORG" }], who: [], did: null, planned: null,
  });
});

test("a shard keeps a line per story through a failed extraction and turns facts off where it cannot keep them", async () => {
  const root = resolve(import.meta.dir, "..", `.story-facts-${crypto.randomUUID()}`);
  try {
    const itemsDirectory = join(root, "items");
    const directory = join(root, "story-facts");
    const article = recorded([{ tokens: ["Acme Acme PROPN ROOT 0"] }], [["Acme", "ORG"]]);
    const settings = await readDigestTextAnalysisSettings(REPOSITORY);
    const open = (at: string) => openShardStoryFacts({
      root: REPOSITORY, itemsDirectory, directory: at, settings, signal: new AbortController().signal,
      transport: async () => Response.json(article.parseReply),
    });
    const story = {
      item_id: "article-0123456789abcdef", title: null, text: article.text, sourceText: article.text,
      published_at: PUBLISHED, truncated: false,
      analysis: readDigestTextAnalysisResponse(article.text, article.reply, 1, 200),
    };
    const first = (await open(directory))!;
    await first.record({ ...story, item_id: "not an item id" });
    await first.record(story);
    await (await open(directory))!.record({ ...story, item_id: "article-fedcba9876543210" });
    const lines = (await readFile(join(directory, STORY_FACTS_FILENAME), "utf8")).trimEnd().split("\n");
    expect(lines.map(line => StoryFactsSchema.parse(JSON.parse(line)).story_key))
      .toEqual([story.item_id, "article-fedcba9876543210"]);

    await writeFile(join(root, "a-file"), "");
    expect(await open(join(root, "a-file"))).toBeUndefined();
    expect(await open(join(itemsDirectory, "facts"))).toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
