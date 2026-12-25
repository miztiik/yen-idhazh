/** Which runtime library does this job load? The one in the newest release that ships it. */
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import type { ServingSettings } from "./declare-serving-contracts";

const Releases = z.array(z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string() })),
}));
// The listing is fetched data: only a tag and a file name of exactly this shape reach a URL or a path.
const TAG = /^v(\d+\.\d+\.\d+)$/u;
const ZIP_REST = /^\d+\.\d+\.\d+\.zip$/u;

export function pickRuntimeRelease(listing: unknown, prefix: string): { version: string; asset: string } {
  for (const release of Releases.parse(listing)) {
    const version = TAG.exec(release.tag_name)?.[1];
    if (release.draft || release.prerelease || version === undefined) continue;
    const asset = release.assets.find(({ name }) => name.startsWith(prefix) && ZIP_REST.test(name.slice(prefix.length)));
    if (asset) return { version, asset: asset.name };
  }
  throw new Error(`No release ships a ${prefix}*.zip`);
}

async function fetchOk(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { headers, signal });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status} for the runtime library`);
  return response;
}

export async function prepareRuntime(input: {
  runtime: ServingSettings["runtime"]; home: string; token: string | undefined; signal: AbortSignal;
}): Promise<{ version: string; library: string }> {
  const { runtime, home, token, signal } = input;
  // The token only raises the listing's rate limit on shared runners; it never reaches the engine process.
  const listing = await fetchOk(runtime.releases_url, token ? { Authorization: `Bearer ${token}` } : {}, signal);
  const release = pickRuntimeRelease(await listing.json(), runtime.asset_prefix);
  const directory = join(home, "runtime", release.version);
  const library = join(directory, basename(runtime.library));
  if (await Bun.file(library).exists()) return { version: release.version, library };

  const staging = join(directory, "staging");
  await mkdir(staging, { recursive: true });
  const archive = join(staging, "runtime.zip");
  await Bun.write(archive, await fetchOk(`${runtime.download_url}/v${release.version}/${release.asset}`, {}, signal));
  const unzip = Bun.spawn(["unzip", "-o", "-j", "-q", archive, runtime.library, "-d", staging], {
    stdin: "ignore", stdout: "ignore", stderr: "inherit", signal,
  });
  if (await unzip.exited !== 0) throw new Error(`The runtime archive has no ${runtime.library}`);
  await rename(join(staging, basename(runtime.library)), library);
  await rm(staging, { recursive: true, force: true });
  return { version: release.version, library };
}
