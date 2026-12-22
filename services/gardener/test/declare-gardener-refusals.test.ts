/** Does a refusal name only a committed config file and a closed rule, and stop any reader that would name more? */
import { describe, expect, test } from "bun:test";
import { BrokenDeclarationSchema, GardenerDeclarationRefusal, HAND_WRITTEN_RULES } from "../src/declare-gardener-refusals";
import type { DeclarationRule } from "../src/declare-gardener-refusals";

const FILE = "config/gardener/seen.json";
// Text no refusal may repeat.
const MARKER = "marker-text-from-the-file";
const named = (changes: Record<string, unknown>) => BrokenDeclarationSchema.safeParse({ file: FILE, rule: "missing", ...changes }).success;

describe("the file a declaration names", () => {
  test.each([
    "config/gardener/seen.json",
    "config/gardener/config/idhazh_gardener.json",
    "corpus/harvested-articles/corpus-squash.meta.json",
  ])("%s is a committed config file or a corpus checkpoint", file => {
    expect(named({ file })).toBe(true);
  });

  test.each([
    ["an absolute path", "/config/gardener/seen.json"],
    ["a drive letter", "C:/config/gardener/seen.json"],
    ["a path that climbs", "config/gardener/../../state/seen.json"],
    ["a backslash", "config\\gardener\\seen.json"],
    ["no .json", "config/gardener/seen.txt"],
    ["a folder that is not config/", "state/seen.json"],
    ["a space", "config/gardener/seen one.json"],
    ["a quote", "config/gardener/\"seen\".json"],
    ["a line break", "config/gardener/seen.json\n"],
    ["nothing", ""],
    ["another file of the corpus", "corpus/harvested-articles/articles.json"],
    ["a checkpoint two folders deep", "corpus/a/b/corpus-squash.meta.json"],
    ["a checkpoint outside a dataset", "corpus/corpus-squash.meta.json"],
    ["a checkpoint of a folder with capitals", "corpus/Harvested/corpus-squash.meta.json"],
  ])("%s is refused", (_label, file) => {
    expect(named({ file })).toBe(false);
  });
});

describe("the rule a declaration names", () => {
  test.each([
    "missing", "unreadable", "not-json", "window-not-days", "too_small@window.value", "custom@monthly_keep_days", "invalid_key@series.*", "unrecognized_keys@",
  ])("%s is a closed rule", rule => {
    expect(named({ rule })).toBe(true);
  });

  test.each([
    ["a sentence", "is missing"],
    ["a space", "too_small@window value"],
    ["a quote", "custom@\"task_names\""],
    ["a double colon", "custom::task_names"],
    ["a line break", "missing\n"],
    ["a line break that starts a second line", "missing\r\nINPUT"],
    ["a capital in the code", "Too_Small@window.value"],
    ["a position left in", "custom@reads.0"],
    ["a path with no code", "@window.value"],
    ["nothing", ""],
    ["more than a rule can be", `custom@${"a".repeat(260)}`],
    ["a kebab word that is on no list", "window-not-day"],
    ["a listed word with a capital", "Window-not-days"],
    ["a listed word with a hyphen after it", "window-not-days-"],
    ["a listed word with a path after it", "window-not-days@window"],
    ["a listed word with a sentence after it", "window-not-days at window.value"],
  ])("%s is refused", (_label, rule) => {
    expect(named({ rule })).toBe(false);
  });

  test("a declaration holds a file and a rule and nothing else", () => {
    expect(named({ message: MARKER })).toBe(false);
  });

  test("each hand-written word is one lower-case kebab word, never a sentence or a contract id", () => {
    for (const word of HAND_WRITTEN_RULES) expect(word).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });
});

describe("a reader that offers more than the grammar", () => {
  test("is stopped by a fixed sentence that holds none of what it offered", () => {
    const offered = `breaks ${MARKER}` as DeclarationRule;
    const stopped = (() => { try { return new GardenerDeclarationRefusal(FILE, offered); } catch (error) { return error; } })();

    expect(stopped).toBeInstanceOf(TypeError);
    expect((stopped as TypeError).message).not.toContain(MARKER);
    expect((stopped as TypeError).message).not.toContain(FILE);
  });

  test("names its file and rule in its own message, in the order the owner prints them", () => {
    expect(new GardenerDeclarationRefusal(FILE, "not-json").message).toBe(`${FILE} not-json`);
  });
});
