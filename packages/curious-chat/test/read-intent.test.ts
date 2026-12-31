import { expect, test } from "bun:test";
import { ChatConfigSchema } from "../src/declare-chat-config";
import { readIntent } from "../src/read-intent";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);

test("a follow-up's search must name the earlier subject", () => {
  const read = readIntent(
    "Intent: Who the strikes affect.\nType: impact\nSearch: Trump administration impact on the economy\n"
    + "Search: Cuba strikes impact on Trump", "who does that affect", "why trump attacked cuba", settings);
  expect(read.searches).toEqual(["Cuba strikes impact on Trump"]);
});

test("a plan that types a question yes/no reads as a fact question", () => {
  const read = readIntent("Intent: Whether it was disclosed.\nType: yes/no", "did google disclose the breach", "", settings);
  expect(read.type).toBe("fact");
});

test("only the labelled lines are read, and a search must name the question's subject", () => {
  const read = readIntent(
    "**Intent:** The reader wants the reasons behind the strike.\nType: why\nQuestion: Why did Trump attack Cuba?\n"
    + "- Search: reasons for the Cuba strike\nSearch 2: US Cuba tension history\nSearch: harbour bridge closure\n"
    + "Trump and Cuba have a long history.\nSearch: Cuba in 2021",
    "why trump attacked cuba", "", settings);
  expect(read).toEqual({
    intent: "The reader wants the reasons behind the strike.", type: "why", question: "Why did Trump attack Cuba?",
    searches: ["reasons for the Cuba strike", "US Cuba tension history"], chat: false, rejected: null,
  });
});
