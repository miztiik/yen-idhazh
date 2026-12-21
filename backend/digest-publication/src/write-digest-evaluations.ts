/** Which admitted evaluation measurements does this publisher file? */
import type { WriterIdentity } from "@idhazh/common-contracts";
import {
  EVAL_ROW_VERSION, EvalRowSchema,
} from "@idhazh/common-contracts/schemas/eval-row";
import {
  persistLedger,
  type LedgerRegistration,
  type LedgerSettings,
  type PersistLedgerResult,
} from "@idhazh/ledger-file-writer";
import type { ReadDigestWorkerItemsResult } from "./read-digest-worker-items";

export async function writeDigestEvaluations(input: {
  admission: ReadDigestWorkerItemsResult;
  writer: WriterIdentity;
  outputRoot: string;
  registration: LedgerRegistration;
  settings: LedgerSettings;
}): Promise<PersistLedgerResult> {
  const rows = input.admission.items.flatMap(item =>
    item.article !== null && item.summary?.status === "ok" && item.evaluation !== null
      ? [item.evaluation]
      : [],
  );
  return persistLedger({
    ledger: "summary-quality-evals",
    rowContract: { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION },
    outputRoot: input.outputRoot,
    writerContext: input.writer,
    registryEntry: input.registration,
    ledgerSettings: input.settings,
    period: { tier: "raw", covers: input.admission.selection.date },
    rows,
  });
}
