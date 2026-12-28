/** Which measured model or prompt is eligible for the next private comparison? */
import { parseArgs } from "node:util";
import { CanaryMatrixInputSchema } from "./declare-canary-matrix";
import { compareMatrixPrompts, rankMatrixModels, readMatrixEvidence, scoreMatrixArm } from "./score-canary-matrix";

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, model: { type: "string" }, result: { type: "string", multiple: true },
  } });
  if (!values.input || !values.result?.length) throw new Error("Name the frozen input and comparison result files");
  const input = CanaryMatrixInputSchema.parse(await Bun.file(values.input).json());
  const evidence = readMatrixEvidence(input, await Promise.all(values.result.map(path => Bun.file(path).json())));
  if (values.model) {
    const base = scoreMatrixArm(input, evidence, values.model, "prompt", "p0");
    const ok = (["p1", "p2"] as const).every(arm =>
      compareMatrixPrompts(input, base, scoreMatrixArm(input, evidence, values.model!, "prompt", arm)).wins);
    console.log(`combine=${ok}`);
  } else {
    const { selected, repair } = rankMatrixModels(input, evidence);
    console.log(`model=${selected ?? ""}\nrepair=${repair}`);
  }
}
