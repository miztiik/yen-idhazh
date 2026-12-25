/** How are one preset's weights fetched by the runtime and identified? */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SmallModel } from "./declare-serving-contracts";
import { runtimeEnvironment, runtimeExecutable } from "./own-engine";

export async function prepareModel(input: { model: SmallModel; home: string; signal: AbortSignal }) {
  const { model, home, signal } = input;
  const directory = join(home, "models", model.id);
  const weights = join(directory, "model.litertlm");
  const marker = join(directory, "source.json");
  const source = JSON.stringify({ repo: model.repo, file: model.file });
  // A preset pointed at other weights under the same id must not keep serving the old ones.
  if (await Bun.file(marker).text().catch(() => null) !== source) await rm(directory, { recursive: true, force: true });
  if (!(await Bun.file(weights).exists())) {
    const child = Bun.spawn(
      [runtimeExecutable(), "import", "--from-huggingface-repo", model.repo, model.file, model.id],
      { env: runtimeEnvironment(home), stdin: "ignore", stdout: "ignore", stderr: "inherit", signal },
    );
    if (await child.exited !== 0) throw new Error(`Could not import ${model.file} from ${model.repo}`);
    await writeFile(marker, source);
  }
  // Recorded, not enforced: the report says which bytes produced its numbers.
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(weights)) hash.update(chunk);
  return { weights_sha256: hash.digest("hex"), weights_bytes: (await stat(weights)).size };
}
