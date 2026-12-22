/** Runs one period maintenance for a Python test: the request as JSON on stdin, the answer as JSON on stdout. */
import { LEDGER_DECLARATIONS, maintainLedgerPeriod } from "../src";
import type { LedgerDeclaration } from "../src";

type Ledger = keyof typeof LEDGER_DECLARATIONS;
type Request = Omit<Parameters<typeof maintainLedgerPeriod>[0], "declaration"> & { ledger: Ledger };

const { ledger, ...request } = JSON.parse(await Bun.stdin.text()) as Request;
// One declaration is picked by name at run time, so its row type is not known here; the call reads it as any object.
const declaration: LedgerDeclaration<object> | undefined = LEDGER_DECLARATIONS[ledger] as unknown as LedgerDeclaration<object> | undefined;
if (declaration === undefined) throw new Error("the request names a ledger nobody declares");
console.log(JSON.stringify(await maintainLedgerPeriod({ ...request, declaration })));
