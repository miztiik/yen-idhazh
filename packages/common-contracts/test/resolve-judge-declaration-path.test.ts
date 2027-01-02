import { expect, test } from "bun:test";
import { resolveJudgeDeclarationPath } from "../src/resolve-judge-declaration-path";

const OWN = "own-folder-judge";
const roster = {
  judge_names: ["content-similarity-judge", OWN],
  declaration_paths: { [OWN]: "judges/own-folder/own-folder-judge.json" },
};

test("a judge is declared at judges/<name>.json unless the roster names its path", () => {
  expect(resolveJudgeDeclarationPath(roster, "content-similarity-judge")).toBe("judges/content-similarity-judge.json");
  expect(resolveJudgeDeclarationPath(roster, OWN)).toBe("judges/own-folder/own-folder-judge.json");
});

test.each(["models/own.json", "/judges/own.json", "judges/../idhazh.json", "judges\\own.json", "judges"])(
  "the declaration path %s is refused", path => {
    expect(() => resolveJudgeDeclarationPath({ ...roster, declaration_paths: { [OWN]: path } }, OWN))
      .toThrow("under judges/");
  });

test("a name judge_names lacks is refused, whether it is asked for or only given a path", () => {
  expect(() => resolveJudgeDeclarationPath(roster, "absent-judge")).toThrow("judge_names");
  const stray = { ...roster, declaration_paths: { "absent-judge": "judges/absent-judge.json" } };
  expect(() => resolveJudgeDeclarationPath(stray, OWN)).toThrow("judge_names");
});
