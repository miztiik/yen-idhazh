/** Which live-telemetry-runs row describes one finished workflow run? */
import { LIVE_TELEMETRY_RUN_ROW_VERSION, LiveTelemetryRunRowSchema } from "@idhazh/common-contracts";
import type { LiveTelemetryRunRow } from "@idhazh/common-contracts";
import type { RecordLiveRunRequest } from "./declare-live-contracts";

const spelled = (raw: string): string => raw.trim().toLowerCase();

function trigger(raw: string): LiveTelemetryRunRow["trigger_event"] {
  const value = spelled(raw);
  if (value === "") return "local";
  return LiveTelemetryRunRowSchema.shape.trigger_event.safeParse(value).data ?? "other";
}

/** `checkout` is the commit whose data the run packed. */
export function buildLiveRunRow(
  request: RecordLiveRunRequest, run: Readonly<{ now: Date; checkout: string }>,
): LiveTelemetryRunRow {
  const recorded = `${run.now.toISOString().slice(0, 19)}Z`;
  const report = request.snapshot;
  const consented = report?.consented_ledger_count ?? 0;
  const packed = Math.min(report?.ledgers_packed ?? 0, consented);
  const changed = Math.min(report?.ledgers_changed ?? 0, packed);
  const setAside = report?.set_aside_count ?? 0;
  const failed = report?.failed_ledger_count ?? 0;
  const outcome = spelled(request.publish_outcome);
  const status: LiveTelemetryRunRow["status"] = outcome === "cancelled" ? "cancelled"
    : outcome === "failure" || outcome === "timed_out" || report === null ? "failed"
      : setAside > 0 || failed > 0 ? "partial_failure"
        : report.status === "unchanged" ? "unchanged" : "pushed";
  return LiveTelemetryRunRowSchema.parse({
    version: LIVE_TELEMETRY_RUN_ROW_VERSION,
    date: recorded.slice(0, 10),
    workflow_run_id: request.workflow_run_id,
    workflow_run_attempt: request.workflow_run_attempt,
    trigger_event: trigger(request.trigger_event),
    source_git_sha: run.checkout,
    recorded_at_utc: recorded,
    duration_ms: report?.duration_ms ?? 0,
    status,
    consented_ledger_count: consented,
    ledgers_packed: packed,
    ledgers_changed: status === "cancelled" || status === "failed" || status === "unchanged" ? 0 : changed,
    files_packed: report?.files_packed ?? 0,
    rows_packed: report?.rows_packed ?? 0,
    bytes_packed: report?.bytes_packed ?? 0,
    set_aside_count: setAside,
    failed_ledger_count: failed,
  });
}
