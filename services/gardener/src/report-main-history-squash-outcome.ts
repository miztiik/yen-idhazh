/** Which one line, warning and exit status does a history rewrite that ran leave for the step log? */
import { escapeWorkflowData } from "@idhazh/common-contracts";
import type { RewriteOutcome } from "./declare-squash-main-history";

export type MainHistorySquashOutcomeReport = {
  readonly line: string;
  // A workflow command the runner shows on the run's page when a branch keeps old history, or null.
  readonly warning: string | null;
  // 0 when the run ended as it meant to, 1 when nothing was published, and 2 when the rewrite refused.
  readonly exitCode: 0 | 1 | 2;
};

function listFacts(outcome: RewriteOutcome): readonly (readonly [string, string | number])[] {
  switch (outcome.status) {
    case "rewritten":
      return [["tip_before", outcome.tip_before], ["tip", outcome.tip], ["root", outcome.root],
        ["collapsed_commits", outcome.collapsed_commits], ["pushes", outcome.pushes],
        ["stale_branches", outcome.stale_branches?.length ?? "unknown"]];
    case "recorded-without-rewrite":
      return [["tip_before", outcome.tip_before], ["tip", outcome.tip], ["pushes", outcome.pushes],
        ["stale_branches", outcome.stale_branches?.length ?? "unknown"]];
    case "pushes-exhausted":
      return [["tip_read", outcome.tip_read], ["tip_now", outcome.tip_now], ["pushes", outcome.pushes]];
    case "dry-run": {
      const squash = outcome.would_collapse;
      return squash === null ? [["would_collapse", "none"]]
        : [["boundary", squash.boundary], ["commits", squash.commits], ["authored", squash.authored]];
    }
    case "refused":
      return [["reason", outcome.reason], ["pushes", outcome.pushes],
        ...(outcome.commit === null ? [] : [["commit", outcome.commit] as const]),
        ...(outcome.error_type === null ? [] : [["error_type", outcome.error_type] as const])];
    case "git-failed":
      return [["command", outcome.command], ["exit_code", outcome.exit_code]];
  }
}

const EXIT_CODES: Readonly<Record<RewriteOutcome["status"], MainHistorySquashOutcomeReport["exitCode"]>> = {
  "rewritten": 0, "recorded-without-rewrite": 0, "dry-run": 0,
  "pushes-exhausted": 1, "git-failed": 1,
  "refused": 2,
};

function warnOfOldHistory(outcome: RewriteOutcome): string | null {
  if (outcome.status !== "rewritten" && outcome.status !== "recorded-without-rewrite") return null;
  if (outcome.stale_branches === null || outcome.stale_branches.length === 0) return null;
  const branches = outcome.stale_branches.join(", ");
  return `::warning title=Old history kept::${escapeWorkflowData(`Delete or move these branches, or full clones stay large: ${branches}`)}`;
}

/**
 * `history <status> key=value ...`. Every value is a closed word, a commit id, a count or a date the schema checked,
 * so the line can hold no `::` that a step log would read as a command. Branch names go only into the warning.
 */
export function reportMainHistorySquashOutcome(outcome: RewriteOutcome): MainHistorySquashOutcomeReport {
  const facts = listFacts(outcome).map(([key, value]) => `${key}=${value}`);
  return { line: ["history", outcome.status, ...facts].join(" "), warning: warnOfOldHistory(outcome), exitCode: EXIT_CODES[outcome.status] };
}
