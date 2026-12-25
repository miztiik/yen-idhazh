/** Which runtime library does this job load? The one in the newest release that ships it. */
import { mkdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import type { ServingSettings } from "./declare-serving-contracts";

const Releases = z.array(z.object({
  tag_name: z.string().regex(/^v?\d[\w.-]*$/),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string(), browser_download_url: z.url({ protocol: /^https$/u }) })),
}));

export function pickRuntimeRelease(listing: unknown, prefix: string): { version: string; url: string } {
  for (const release of Releases.parse(listing)) {
    if (release.draft || release.prerelease) continue;
    const asset = release.assets.find(({ name }) => name.startsWith(prefix) && name.endsWith(".zip"));
    if (asset) return { version: release.tag_name.replace(/^v/u, ""), url: asset.browser_download_url };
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
  await Bun.write(archive, await fetchOk(release.url, {}, signal));
  const unzip = Bun.spawn(["unzip", "-o", "-j", "-q", archive, runtime.library, "-d", staging], {
    stdin: "ignore", stdout: "ignore", stderr: "inherit", signal,
  });
  if (await unzip.exited !== 0) throw new Error(`The runtime archive has no ${runtime.library}`);
  await rename(join(staging, basename(runtime.library)), library);
  await rm(staging, { recursive: true, force: true });
  return { version: release.version, library };
}
