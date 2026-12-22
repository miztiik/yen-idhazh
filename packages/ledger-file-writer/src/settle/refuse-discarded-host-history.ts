/** Would keeping one host row over another discard a historical reading the kept row does not carry? */
import { HOST_HARDWARE_VERSION } from "@idhazh/common-contracts";
import { SettleRefused } from "./settle-refused";

// Wire vocabulary shared with Python's `HOST_MODEL_FIELDS` and `LEGACY_CPU_FIELDS`; a test holds both to the row schemas
// and to Python, because a field renamed in one place would let a reading go without anyone noticing.
export const HOST_MODEL_FIELDS: ReadonlySet<string> = new Set(["model_load_ms", "server_prompt_tokens", "server_prompt_seconds"]);
export const LEGACY_CPU_FIELDS: ReadonlySet<string> = new Set(["cores", "threads", "mhz_max", "mhz_at_probe"]);

/**
 * Port of `preserve_history` in Python's `_settle_host_rows`. The current hardware capture holds nothing historical. Any
 * older row refuses when one of its filled cells is empty in the row that stays, or, for a model or legacy CPU cell, when
 * the two rows were written under different stamps and the kept row reads another value: a repack must not turn a
 * reading into a gap or into a different reading.
 */
export function refuseDiscardedHostHistory(dropped: object, winner: object): void {
  const old = dropped as Readonly<Record<string, unknown>>;
  const kept = winner as Readonly<Record<string, unknown>>;
  if (old.version === HOST_HARDWARE_VERSION) return;
  const discards = Object.entries(old).some(([name, reading]) =>
    reading !== null && reading !== undefined && (
      kept[name] === null || kept[name] === undefined
      || ((HOST_MODEL_FIELDS.has(name) || LEGACY_CPU_FIELDS.has(name))
        && old.version !== kept.version && kept[name] !== reading)));
  if (discards) throw new SettleRefused("host-history-discarded", "host-fingerprint");
}
