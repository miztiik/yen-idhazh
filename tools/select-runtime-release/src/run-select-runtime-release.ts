/** What does the runtime selection step print: the release outputs, or the reason there are none? */
// Imported by path so a job can run this before it installs anything.
import { writeLogLine } from "../../../packages/common-contracts/src/write-log-line";
import { describeRuntimeRelease } from "./describe-runtime-release";

try {
  process.stdout.write(await describeRuntimeRelease(process.env));
} catch (error) {
  writeLogLine(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
