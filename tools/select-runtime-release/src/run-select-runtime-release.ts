/** What does the runtime selection step print: the release outputs, or the reason there are none? */
import { describeRuntimeRelease } from "./describe-runtime-release";

try {
  process.stdout.write(await describeRuntimeRelease(process.env));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
