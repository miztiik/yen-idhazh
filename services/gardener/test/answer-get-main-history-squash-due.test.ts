/** Does the due check hold its connection open before it starts when it is measured, and keep the listener's timeout when it is not? */
import { afterAll, describe, expect, test } from "bun:test";
import { getMainHistorySquashDueRoute } from "../src/answer-get-main-history-squash-due";
import { buildHistoryCheckStartup, makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

async function answerFor(changes: Record<string, unknown>, holdOpen: () => void): Promise<unknown> {
  // A root that holds no config and no data root beside it: an answer is a refusal, and nothing is read or written.
  const root = await makeCheckoutRoot();
  const startup = buildHistoryCheckStartup({ history_root: "../no-history-root-here", ...changes });
  return getMainHistorySquashDueRoute.answer(undefined, { root, startup, signal: new AbortController().signal, holdOpen });
}

describe("the due check's connection", () => {
  test("is held open before a measured check does anything, so a slow machine listener cannot lose the answer", async () => {
    const held = new Error("held open");

    await expect(answerFor({ control: { run_id: "2026-12-21-17" } }, () => { throw held; })).rejects.toBe(held);
  });

  test("is left under the listener's timeout by an unmeasured check, which reads three small files", async () => {
    let held = 0;

    expect(await answerFor({}, () => { held += 1; })).toMatchObject({ status: "refused", code: "INPUT" });
    expect(held).toBe(0);
  });
});
