/** Which surface reads each host-fingerprint column, and which columns does no surface read yet? */
import type { HostFingerprintRow } from "./schemas/host-fingerprint.schema";

type Column = keyof HostFingerprintRow;

/**
 * A reader is where the value becomes an answer, not where it is written or carried past.
 * One reader per column: the one that would notice first if the column stopped arriving.
 * When several panel queries declare a column, the first in module order owns it. A listed
 * reader can still discard the value; only the browser check sees what is drawn.
 */
export const HOST_FINGERPRINT_COLUMN_READERS = {
  "frontend/src/lib/console/queries/machine.ts": [
    "version", "date", "run_id", "job", "pipeline_name", "task_name", "shard", "fingerprint",
    "fingerprint_version", "cpu_model", "l3_cache_bytes", "cpu_logical_processors",
  ],
  "frontend/src/lib/console/queries/hardware-tabs.ts": ["cpu_allowed_processors"],
  "backend/digest-publication/src/read-console-band-host-evidence.ts": [
    "server_prompt_tokens", "server_prompt_seconds",
  ],
} as const satisfies Readonly<Record<string, readonly Column[]>>;

/** Columns nothing reads, under the question each group would answer if a surface drew it. */
export const UNREAD_HOST_FINGERPRINT_COLUMNS = {
  "Machine detail retained in records after its Hardware presentation was removed": [
    "cpu_vendor", "cpu_family", "cpu_model_number", "cpu_stepping", "microcode",
    "cpu_physical_cores", "cpu_quota_cores", "cpu_quota_state", "cpu_target_measured_at",
    "cpu_observed_mhz", "cpu_reported_max_mhz", "flags", "boot_seconds", "memcpy_gib_s",
    "memcpy_probe_mib", "vm_size", "vm_location", "vm_zone", "vm_fault_domain",
  ],
  "Historical machine label and sampling instant": ["measured_at", "runner_name"],
  "Historical model load retained for compatibility": ["model_load_ms"],
  "Total machine RAM returned by the fingerprint API, not drawn by the console": [
    "machine_memory_total_mib",
  ],
} as const satisfies Readonly<Record<string, readonly Column[]>>;
