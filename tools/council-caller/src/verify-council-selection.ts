/** Match the workflow's Council selection to the copy included with the original prepared work. */
import { isDeepStrictEqual } from "node:util";
import { CouncilSelectionSchema, type CouncilSelection } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { councilDestination, ensureCouncilDirectory, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { encodeCouncilSelection } from "./council-invocation";
import { PLANNER_BUNDLE } from "./council-preparation-files";
import { optionalCouncilControlFile } from "./locate-council-downloads";

const SelectionMember = "selection.json";

export async function publishCouncilSelection(root: string, selection: CouncilSelection) {
  await ensureCouncilDirectory(root, PLANNER_BUNDLE);
  const destination = await councilDestination(root, `${PLANNER_BUNDLE}/${SelectionMember}`, true);
  await writeAtomically(destination, Buffer.from(encodeCouncilSelection(selection), "utf8"));
}

export async function verifyCouncilSelection(root: string, planner: string, selection: CouncilSelection) {
  const bytes = await optionalCouncilControlFile(root, `${planner}/${SelectionMember}`);
  if (bytes === undefined || !isDeepStrictEqual(CouncilSelectionSchema.parse(JSON.parse(bytes.toString("utf8"))), selection)) {
    throw new PreparedWorkRefused("Council preparation did not carry this draw's selection");
  }
}
