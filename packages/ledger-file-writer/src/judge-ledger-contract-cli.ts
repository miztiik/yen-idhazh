/** Accept one fixed-command judge contract request on stdin; never open a caller-named path. */
import { judgeLedgerContract } from "./judge-ledger-contract";

if (process.argv.length !== 2) throw new Error("Judge contract command takes no arguments");
try {
  const result = judgeLedgerContract(JSON.parse(await Bun.stdin.text()));
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  // Payloads and validator messages can contain model output; only the failure category leaves the process.
  console.error(JSON.stringify({
    stage: "judge-ledger-contract",
    reason: error instanceof SyntaxError ? "invalid-json" : "invalid-contract",
  }));
  process.exitCode = 1;
}
