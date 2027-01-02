/** Does the Thinkle docs page state the committed settings and a committed exchange? */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadThinkleConfig } from "../src/load-thinkle-config";

const root = join(import.meta.dir, "..", "..", "..");
const page = readFileSync(join(root, "docs", "concepts", "thinkle", "index.html"), "utf8");
const { settings } = await loadThinkleConfig(root);

const marked = (attribute: "setting" | "example") =>
  [...page.matchAll(new RegExp(`data-${attribute}="([^"]+)">([^<]*)<`, "g"))].map(([, key, text]) => [key!, text!]);

test("every number and name the page marks is the committed setting", () => {
  expect(marked("setting").length).toBeGreaterThan(0);
  for (const [path, text] of marked("setting")) {
    const value = path!.split(".").reduce<unknown>((held, key) => (held as Record<string, unknown>)[key], settings);
    expect([path, text]).toEqual([path, typeof value === "number" ? value.toLocaleString("en") : String(value)]);
  }
});

test("the page's exchange is one the judge is tested against", () => {
  const shown = Object.fromEntries(marked("example"));
  const known = settings.known_answers.find(each => each.a === shown.a && !each.names_real_thing);
  expect(shown).toEqual({ a: known?.a, b: known?.b });
});
