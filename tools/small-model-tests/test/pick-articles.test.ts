import { describe, expect, test } from "bun:test";
import { UNTRUSTED_CLOSE, UNTRUSTED_OPEN } from "@idhazh/common-contracts/source-text";
import { chooseArticles, orderByMedianLength, readLengthLine, withoutArticleText, writingRate } from "../src/pick-articles";
import { describeWorkerMachine } from "../src/read-worker-machine";

type Selected = Parameters<typeof chooseArticles>[0][number];

const article = (item_id: string, publisher_id: string, length: number) =>
  ({ item_id, publisher_id, feed_id: publisher_id, title: "T", article_text: "a".repeat(length) }) as Selected;

const answered = { length_line: "", reference: null as never };

describe("picking digest articles", () => {
  test("the median length comes first", () => {
    const ordered = orderByMedianLength([article("far", "a", 10), article("mid", "b", 50), article("near", "c", 45), article("big", "d", 90)]);
    expect(ordered.map(entry => entry.item_id)).toEqual(["mid", "near", "far", "big"]);
  });

  test("one per publisher, only articles production answered and that fit", async () => {
    const articles = [
      article("unanswered", "a", 50), article("first", "b", 49), article("same-publisher", "b", 51),
      article("too-long", "c", 61), article("second", "d", 30),
    ];
    const chosen = await chooseArticles(articles, { digest_articles: 2, input_max_chars: 60 },
      async entry => entry.item_id === "unanswered" ? null : answered);
    expect(chosen.map(entry => entry.article.item_id)).toEqual(["first", "second"]);
  });
});

describe("what production ran on", () => {
  test("names the processor and takes the model server's highest sampled memory", () => {
    const tasks = [{ process_measurements: [
      { role: "digest-worker", slot: 0, rss_peak_sampled_kib: 900 },
      { role: "model-server", slot: 0, rss_peak_sampled_kib: 300 },
    ] }, { process_measurements: null }];
    expect(describeWorkerMachine([{ cpu_model: "a processor" }], tasks))
      .toEqual({ cpu_model: "a processor", peak_memory_bytes: 300 * 1024 });
    expect(describeWorkerMachine([], [])).toEqual({ cpu_model: null, peak_memory_bytes: null });
  });

  test("states the summary call's writing rate only when it was timed", () => {
    expect(writingRate({ output_tokens: 75, decode_ms: 4000 })).toBe(18.75);
    expect(writingRate({ output_tokens: 75, decode_ms: 0 })).toBeNull();
    expect(writingRate(null)).toBeNull();
  });
});

describe("captured production request", () => {
  const prompt = `<system>Write.\n<user>${UNTRUSTED_OPEN}\nThe article.\n${UNTRUSTED_CLOSE}\n\nWrite the summary in about 127 words: 2 paragraph(s) of 2 to 3 sentences.<end>`;
  const template = "Write the summary in about $summary_words words: $paragraphs paragraph(s) of $min_sentences_per_paragraph to $max_sentences_per_paragraph sentences.\n";

  test("yields its length line and hides the article", () => {
    expect(readLengthLine(prompt, template))
      .toBe("Write the summary in about 127 words: 2 paragraph(s) of 2 to 3 sentences.");
    expect(withoutArticleText(prompt)).not.toContain("The article.");
    expect(withoutArticleText(prompt)).toContain("[article text]");
  });

  test("a changed template is reported, not guessed", () => {
    expect(() => readLengthLine(prompt, "Summarise in $summary_words words.")).toThrow("length line");
  });
});
