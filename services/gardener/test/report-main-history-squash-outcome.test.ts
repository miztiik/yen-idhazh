/** Does each way a history rewrite can end read as its one `history ...` line and exit status? */
import { describe, expect, test } from "bun:test";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import { SquashMainHistoryResultSchema } from "../src/declare-squash-main-history";
import { reportMainHistorySquashOutcome } from "../src/report-main-history-squash-outcome";

const TIP_BEFORE = "a".repeat(40);
const TIP = "b".repeat(40);
const ROOT = "c".repeat(40);

// Every outcome is one the reply's own schema accepts, so no line is asserted for a shape that cannot arrive.
const report = (result: unknown) =>
  reportMainHistorySquashOutcome(SquashMainHistoryResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "ran", result }).result);

describe("the closing line of a rewrite that ran", () => {
  test.each([
    [{ status: "rewritten", tip_before: TIP_BEFORE, tip: TIP, root: ROOT, collapsed_commits: 3, pushes: 2, stale_branches: [] },
      `history rewritten tip_before=${TIP_BEFORE} tip=${TIP} root=${ROOT} collapsed_commits=3 pushes=2 stale_branches=0`, 0],
    [{ status: "recorded-without-rewrite", tip_before: TIP_BEFORE, tip: TIP, pushes: 1, stale_branches: null },
      `history recorded-without-rewrite tip_before=${TIP_BEFORE} tip=${TIP} pushes=1 stale_branches=unknown`, 0],
    [{ status: "dry-run", would_collapse: { boundary: ROOT, commits: 2, authored: "2026-10-01T00:00:00+05:30" } },
      `history dry-run boundary=${ROOT} commits=2 authored=2026-10-01T00:00:00+05:30`, 0],
    [{ status: "dry-run", would_collapse: null }, "history dry-run would_collapse=none", 0],
    [{ status: "pushes-exhausted", tip_read: TIP_BEFORE, tip_now: TIP, pushes: 3 },
      `history pushes-exhausted tip_read=${TIP_BEFORE} tip_now=${TIP} pushes=3`, 1],
    [{ status: "git-failed", command: "push", exit_code: 1 }, "history git-failed command=push exit_code=1", 1],
    [{ status: "refused", reason: "dirty-tree", pushes: 0, commit: null, error_type: null }, "history refused reason=dirty-tree pushes=0", 2],
    [{ status: "refused", reason: "replay-refused", pushes: 1, commit: ROOT, error_type: null },
      `history refused reason=replay-refused pushes=1 commit=${ROOT}`, 2],
    [{ status: "refused", reason: "record-failed", pushes: 0, commit: null, error_type: "TypeError" },
      "history refused reason=record-failed pushes=0 error_type=TypeError", 2],
  ])("%j reads as %s with exit %i", (result, line, exitCode) => {
    expect(report(result)).toEqual({ line, warning: null, exitCode: exitCode as 0 | 1 | 2 });
  });

  test("warns by name about each branch that keeps old history", () => {
    const { line, warning } = report({
      status: "recorded-without-rewrite", tip_before: TIP_BEFORE, tip: TIP, pushes: 1, stale_branches: ["compare/judges", "old-probe"],
    });

    expect(line).toEndWith(" stale_branches=2");
    expect(warning).toBe("::warning title=Old history kept::Delete or move these branches, or full clones stay large: compare/judges, old-probe");
  });
});
