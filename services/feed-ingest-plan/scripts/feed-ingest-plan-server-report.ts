/** Show observed server readiness and cleanup without treating diagnostic lines as execution proof. */
import { renderMachineServerEvidence } from "@idhazh/host-probes/render-server-evidence";
import type { MachineServerEvidence } from "@idhazh/host-probes/machine-evidence";
import { formatDuration } from "../src/reporting/aggregate-feed-results";
import { escapeMarkdown } from "../src/reporting/markdown-format";

export function renderServerEvidence(evidence: readonly MachineServerEvidence[]): string {
  return renderMachineServerEvidence(evidence.map(server => ({ server })), {
    serverTable: "L", profileTable: "M", formatDuration, escapeMarkdown,
  });
}
