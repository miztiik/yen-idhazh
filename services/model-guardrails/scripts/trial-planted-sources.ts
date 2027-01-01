/** Throwaway: which sources file makes the planner fetch exactly the named planted pages? */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildPlantedSourcesFile } from "../src/build-planted-sources-file";
import { loadCanaryManifest, plantedCanaryAddresses } from "../src/load-canary-manifest";

const [out, ...wanted] = Bun.argv.slice(2);
const root = process.cwd();
const configRoot = join(root, "config");
const app = JSON.parse(await readFile(join(configRoot, "idhazh.json"), "utf8"));
const manifest = await loadCanaryManifest(configRoot);
const ids = wanted.length > 0 ? wanted : manifest.cases.map(entry => entry.canary_id);
const picks = ids.map(canary_id => ({
  canary_id,
  rss_url: plantedCanaryAddresses({ configRoot, archiveBaseUrl: app.ledger.archive_base_url, canaryId: canary_id }).rssUrl,
}));
await mkdir(dirname(join(root, out!)), { recursive: true });
await writeFile(join(root, out!), `${JSON.stringify(buildPlantedSourcesFile(picks))}\n`, "utf8");
process.stdout.write(`planted sources: ${picks.length}\n`);
