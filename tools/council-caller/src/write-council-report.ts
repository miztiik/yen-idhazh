/** Append one Actions summary from saved evidence, without running or settling any Council work. */
import { appendFile } from "node:fs/promises";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readCouncilReport } from "./read-council-report";
import { readCouncilMachineReport } from "./read-council-report-machine";
import { REPORT_BYTES } from "./read-council-report-proof";
import { renderCouncilReport } from "./render-council-report";

export async function writeCouncilReport(root: string, env: NodeJS.ProcessEnv) {
  const destination = env.GITHUB_STEP_SUMMARY;
  if (!destination) throw new Error("No Actions summary destination");
  const report = await readCouncilReport(root, env);
  const observations = await readCouncilMachineReport(root, report);
  let { markdown, logs } = renderCouncilReport(report, observations);
  if (Buffer.byteLength(markdown) > REPORT_BYTES) {
    ({ markdown, logs } = renderCouncilReport(report));
    markdown += "\nMachine observations were omitted because the Actions summary exceeded its size limit.\n";
  }
  if (Buffer.byteLength(markdown) > REPORT_BYTES) throw new Error("Council summary exceeds the Actions limit");
  await appendFile(destination, markdown, "utf8");
  return logs;
}

if (import.meta.main) {
  try {
    const logs = await writeCouncilReport(process.cwd(), process.env);
    if (logs.length) process.stdout.write(`${logs.join("\n")}\n`);
  } catch {
    writeLogLine("::error title=Council reporting::Could not write the Council summary; collection outcome is unchanged");
    process.exitCode = 1;
  }
}
