/** How are one preset's weights fetched from the model hub and identified? */
import { downloadFileToCacheDir } from "@huggingface/hub";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { SmallModel } from "./declare-serving-contracts";

export async function prepareModel(input: { model: SmallModel; home: string; signal: AbortSignal }) {
  const { model, home, signal } = input;
  // The hub cache is keyed by repository, commit and file, so a preset pointed elsewhere never reads old weights.
  const weights = await downloadFileToCacheDir({
    repo: model.repo,
    path: model.file,
    cacheDir: join(home, "hub"),
    fetch: ((url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      fetch(url, { ...init, signal })) as typeof fetch,
  });
  // Recorded, not enforced: the report says which bytes produced its numbers.
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(weights)) hash.update(chunk);
  return { path: weights, weights_sha256: hash.digest("hex"), weights_bytes: (await stat(weights)).size };
}
