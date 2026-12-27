import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { readPlainText } from "../src/read-plain-text";
import { readStoryFactRules } from "../src/read-story-facts-settings";

const rules = (await readStoryFactRules(resolve(import.meta.dir, "../../.."), "en")).plain_text;
const prose = (markdown: string) => readPlainText(markdown, rules);

test("prose keeps its words and link labels, without link, image, heading or emphasis markup", () => {
  expect(prose([
    "## Acme agrees to buy Globex for two billion dollars",
    "[Acme]([link] \"Acme | Home\") said **on Tuesday** it will buy _Globex_ and see [omitted] [link].",
    "| Acme's price for Globex | two billion dollars |\n| - | - |\n| Expected to close in | June next year |",
    "```\ncode()\n```",
    "> The deal is final.",
  ].join("\n\n"))).toBe([
    "Acme agrees to buy Globex for two billion dollars", "Acme said on Tuesday it will buy Globex and see .",
    "Acme's price for Globex two billion dollars", "Expected to close in June next year", "The deal is final.",
  ].join("\n\n"));
});

test("a link whose closing bracket went with its address still reads as a link", () => {
  expect(prose("Shares of [Acme]([link] rose on Tuesday.")).toBe("Shares of Acme rose on Tuesday.");
});

test("navigation, link cards, related links and short furniture are left out", () => {
  expect(prose([
    "Search",
    "Advertisement [Business News]([link] \"Business News\")",
    "- [Our Planet]([link])\n- [Podcast]([link])",
    "1. [\n\n![Related]([link])\n\nGlobex wins a big contract on Monday.\n\n]([link] \"Globex wins\")",
    "Also read: [Globex wins a big contract on Monday]([link])",
    "Join Our WhatsApp Channel",
    "Acme bought Globex on Tuesday.",
  ].join("\n\n"))).toBe("Acme bought Globex on Tuesday.");
});

test("captions are left out, whether they repeat the image's description or end in a credit", () => {
  expect(prose([
    "![A view of the Acme headquarters in London, December 21, 2026.]([link])",
    "A view of the Acme headquarters in London, December 21, 2026.",
    "![]([link]",
    "A man walks past the Globex tower in Paris, December 22, 2026. REUTERS/Jane Doe",
    "![Acme logo]([link])",
    "Acme bought Globex on Tuesday, adding the Acme logo to its offices.",
    "![]([link])\nProtesters outside the court (File photo)",
    "The court ruled on Monday.",
    "![]([link])",
    "Acme's chief executive told shareholders on Monday:",
  ].join("\n\n"))).toBe([
    "Acme bought Globex on Tuesday, adding the Acme logo to its offices.", "The court ruled on Monday.",
    "Acme's chief executive told shareholders on Monday:",
  ].join("\n\n"));
});
