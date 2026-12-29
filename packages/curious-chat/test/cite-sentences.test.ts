import { expect, test } from "bun:test";
import { citeSentences } from "../src/cite-sentences";

const stop = new Set(["the", "a", "he", "that", "were", "and", "in", "its", "to", "was", "said"]);
const settings = { min_share: 0.5, margin: 0.15 };
const stories = [
  "Trump strikes Cuba over offensive weapons\nPresident Trump announced a missile strike on a naval shipyard.",
  "Strikes were limited and defensive\nTrump said the strikes were limited and defensive.",
  "Cuba protests\nCrowds protested across Havana.",
];
const cite = (shown: string) => citeSentences(shown, stories, stop, settings);

test("a sentence cites the story its words come from, keeping the model's number when that one is as good", () => {
  const right = "Trump announced a missile strike on the shipyard [1]. He said the strikes were limited and defensive [2].";
  expect(cite(right)).toBe(right);
  expect(cite("Trump announced a missile strike on the shipyard. He said the strikes were limited and defensive. [1]"))
    .toBe("Trump announced a missile strike on the shipyard [1]. He said the strikes were limited and defensive [2].");
  expect(cite("- Crowds protested across Havana [1]")).toBe("- Crowds protested across Havana [3]");
  // Two sources on one sentence set accounts side by side, so neither is dropped.
  const paired = "Trump announced a missile strike, as crowds protested across Havana [1][3].";
  expect(cite(paired)).toBe(paired);
});

test("a refusal, a lead-in, a question heading and words no story holds keep their marks", () => {
  for (const shown of ["I don't know. None of the stories answer that.", "Here are the latest stories:",
    "Why did Trump strike the shipyard?", "Markets in Tokyo rallied sharply [2]."]) expect(cite(shown)).toBe(shown);
});
