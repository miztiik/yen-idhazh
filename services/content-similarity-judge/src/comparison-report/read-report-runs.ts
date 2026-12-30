/** Which frozen input and result files does one comparison run folder hold? */
import { stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { CanaryMatrixInputSchema, type MatrixInput, type MatrixResult } from "../declare-canary-matrix";
import { readMatrixEvidence } from "../read-canary-matrix";

export type ReportRunFolder = { folder: string; input: MatrixInput; results: MatrixResult[] };

async function naming<T>(file: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : "unreadable"}`, { cause: error });
  }
}

/** One result file per model and slice; a file not there yet is a slice not read yet. */
export async function readReportRun(folder: string): Promise<ReportRunFolder> {
  const name = basename(resolve(folder));
  if (!(await naming(name, () => stat(folder))).isDirectory()) {
    throw new Error(`${name}: --results names a folder holding input.json and its result files`);
  }
  const input = await naming(`${name}/input.json`, async () =>
    CanaryMatrixInputSchema.parse(await Bun.file(join(folder, "input.json")).json()));
  if (input.cases_sha256 === null) throw new Error(`${name}/input.json: the report needs a full run, not a thinking proof`);
  const documents: unknown[] = [];
  for (const model of input.settings.models) {
    for (let slice = 0; slice < input.slices; slice++) {
      const file = `${model.key}-slice-${slice}.json`;
      const handle = Bun.file(join(folder, file));
      if (await handle.exists()) documents.push(await naming(`${name}/${file}`, () => handle.json()));
    }
  }
  return { folder: name, input, results: await naming(name, async () => readMatrixEvidence(input, documents)) };
}
