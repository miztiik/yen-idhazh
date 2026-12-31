import { expect, test } from "bun:test";
import { watchHidden, type HideablePage } from "../src/watch-hidden";

test("counts only the time the page was hidden, up to the moment it stops", () => {
  let time = 0;
  let listener = () => {};
  const page = {
    visibilityState: "visible",
    addEventListener: (_type: string, added: () => void) => { listener = added; },
    removeEventListener: () => { listener = () => {}; },
  } satisfies HideablePage;
  const show = (at: number, state: string) => {
    time = at;
    page.visibilityState = state;
    listener();
  };
  const hiddenFor = watchHidden(page, () => time);
  show(100, "hidden");
  show(400, "visible");
  show(500, "hidden");
  time = 700;
  expect(hiddenFor()).toBe(500);
});
