/** Prints the rows the stored-row reader returns for named files, as JSON for the Python differential. */
import {
  councilRunRecordsAdmission, COUNCIL_RUN_RECORD_WRITTEN_VERSIONS, hostFingerprintAdmission, readStoredLedgerFile,
  StoredLedgerFileRefused, taskPerformanceAdmission,
} from "../src";
import type { LedgerAdmission, LedgerRegistration } from "../src";

const ADMISSIONS: Readonly<Record<string, LedgerAdmission<object>>> = {
  "council-run-records": councilRunRecordsAdmission as LedgerAdmission<object>,
  "host-fingerprint": hostFingerprintAdmission as LedgerAdmission<object>,
  "task-performance": taskPerformanceAdmission as LedgerAdmission<object>,
};

const { state, registration, paths } = await Bun.stdin.json() as {
  state: string; registration: LedgerRegistration; paths: string[];
};
const admission = ADMISSIONS[registration.name];
if (admission === undefined) throw new Error(`no admission for ${registration.name}`);
const files = [];
for (const path of paths) {
  try {
    const file = await readStoredLedgerFile({ root: state, path, registration, admission });
    files.push({ path, ok: true, migrated: file.migrated, rows: file.rows });
  } catch (error) {
    if (!(error instanceof StoredLedgerFileRefused)) throw error;
    files.push({ path, ok: false, reason: error.reason });
  }
}
process.stdout.write(`${JSON.stringify({ files, council_versions: COUNCIL_RUN_RECORD_WRITTEN_VERSIONS })}\n`);
