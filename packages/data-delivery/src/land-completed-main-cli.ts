/** Read one publication request from the owning producer and return its terminal proof. */
import { writeLogLine } from "../../common-contracts/src/write-log-line";
import { landCompletedMainBatch } from "./land-completed-main-batch";
import { MainDeliveryResultSchema } from "./main-delivery-contract";

const [repository, sourceRoot, ...extra] = Bun.argv.slice(2);
if (!repository || !sourceRoot || extra.length) {
  writeLogLine(JSON.stringify({ event: "main-delivery", status: "preparation-failure", detail: "Expected checkout and source root" }));
  process.exit(1);
}

// Git may fetch the named ref, but must not lazily download unrelated blobs.
process.env.GIT_NO_LAZY_FETCH = "1";

let request: unknown;
try {
  request = JSON.parse(await Bun.stdin.text());
} catch (error) {
  if (!(error instanceof SyntaxError)) throw error;
}
const result = MainDeliveryResultSchema.parse(await landCompletedMainBatch(request, { repository, sourceRoot }));
process.stdout.write(`${JSON.stringify(result)}\n`);
