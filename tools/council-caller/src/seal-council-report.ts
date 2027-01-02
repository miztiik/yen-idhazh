/** Bind the exact report bytes to the current job before its existing artifact upload. */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { councilDestination, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { parseMachineServerEvidence } from "@idhazh/host-probes/machine-evidence";
import {
  ReportSeal, reportInvocation, reportMachineFile, reportSealVersion, reportSlots, reportWriter,
} from "./council-report-slots";
import { reportFile, reportText } from "./read-council-report-proof";

export async function retainCouncilServerEvidence(root: string, directory: string, outgoing: string,
  run: { run_id: string; attempt: number }) {
  const bytes = await reportFile(root, `${directory}/hono-server-machine.json`);
  if (bytes === undefined) return;
  parseMachineServerEvidence(JSON.parse(reportText(bytes)), run);
  await writeAtomically(await councilDestination(root, `${outgoing}/${reportMachineFile}`), bytes);
}

export async function sealCouncilReport(root: string, env: NodeJS.ProcessEnv) {
  const { invocation } = reportInvocation(env);
  const writer = reportWriter(env);
  const { outgoing, events, seal } = reportSlots(writer);
  const eventBytes = events === null ? undefined : await reportFile(root, `${outgoing}/${events}`);
  const machineBytes = await reportFile(root, `${outgoing}/${reportMachineFile}`);
  if (eventBytes === undefined && machineBytes === undefined) return;
  const proof = ReportSeal.parse({
    version: reportSealVersion, invocation, writer,
    events: eventBytes === undefined ? null : measureBytes(eventBytes),
    machine: machineBytes === undefined ? null : measureBytes(machineBytes),
  });
  await writeAtomically(await councilDestination(root, `${outgoing}/${seal}`), Buffer.from(JSON.stringify(proof)));
}

if (import.meta.main) {
  try { await sealCouncilReport(process.cwd(), process.env); }
  catch {
    writeLogLine("::warning title=Council reporting::Could not seal the producing job's report evidence");
    process.exitCode = 1;
  }
}
