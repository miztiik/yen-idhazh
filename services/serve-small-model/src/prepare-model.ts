/** How are one preset's weights fetched by the runtime and identified? */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { SmallModel } from "./declare-serving-contracts";
import { runtimeEnvironment, runtimeExecutable } from "./own-engine";

export async function prepareModel(input: { model: SmallModel; home: string; signal: AbortSignal }) {
  const { model, home, signal } = input;
  const weights = join(home, "models", model.id, "model.litertlm");
  if (!(await Bun.file(weights).exists())) {
    const child = Bun.spawn(
      [runtimeExecutable(), "import", "--from-huggingface-repo", model.repo, model.file, model.id],
      { env: runtimeEnvironment(home), stdin: "ignore", stdout: "ignore", stderr: "inherit", signal },
    );
    if (await child.exited !== 0) throw new Error(`Could not import ${model.file} from ${model.repo}`);
  }
  // Recorded, not enforced: the report says which bytes produced its numbers.
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(weights)) hash.update(chunk);
  return { weights_sha256: hash.digest("hex"), weights_bytes: (await stat(weights)).size };
}
