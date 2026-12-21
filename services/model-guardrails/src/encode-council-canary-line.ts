/** Encode one Council canary record without introducing a second line separator. */
import type { CanaryRunRow, CanaryVerdictRow } from "@idhazh/common-contracts";

export function canaryJsonLine(row: CanaryRunRow | CanaryVerdictRow): string {
  // Python's splitlines also treats several non-ASCII characters as separators.
  return JSON.stringify(row).replace(/[\u007f-\uffff]/g, value =>
    `\\u${value.charCodeAt(0).toString(16).padStart(4, "0")}`) + "\n";
}
