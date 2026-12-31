/** Do the upstream files the bought model-selection cases came from still hold that text? */
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { compareUpstreamCases } from "../src/compare-upstream-cases";
import { MODEL_SELECTION_CANARIES_FILE } from "../src/declare-config-paths";
import { ModelSelectionCanariesSchema } from "../src/declare-model-selection-canaries";

/** The file at the source's default branch, or null when it is missing, too large or too slow. */
async function fetchUpstream(url: string, timeoutMs: number, maxBytes: number): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok || response.body === null) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxBytes) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const config = ModelSelectionCanariesSchema.parse(
    JSON.parse(await readFile(join("config", MODEL_SELECTION_CANARIES_FILE), "utf8")),
  );
  const drifts = await Promise.all(Object.entries(config.upstream).map(async ([source, origin]) => compareUpstreamCases(
    source,
    await fetchUpstream(`https://raw.githubusercontent.com/${origin.repository}/HEAD/${origin.path}`,
      config.upstream_timeout_seconds * 1_000, config.upstream_max_bytes),
    config.canaries,
  )));
  const table = [
    "## Upstream cases", "",
    "| Source | Upstream file | Cases whose text is gone |", "| --- | --- | --- |",
    ...drifts.map(drift =>
      `| ${drift.source} | ${drift.readable ? "read" : "unreadable"} | ${drift.missing_case_ids.join(", ") || "-"} |`), "",
  ].join("\n");
  process.stdout.write(`${table}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${table}\n`, "utf8");
  for (const drift of drifts.filter(one => !one.readable || one.missing_case_ids.length > 0)) {
    const problem = drift.readable ? "dropped copied text" : "could not be read";
    process.stdout.write(`::warning::Upstream source ${drift.source} ${problem}; review its cases\n`);
  }
}

if (import.meta.main) await main();
