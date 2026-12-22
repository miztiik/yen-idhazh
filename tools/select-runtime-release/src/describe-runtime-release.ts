/** Which two step outputs describe the runtime release a run installs? */
import { readReleaseListing } from "./read-release-listing";
import { selectRuntimeRelease } from "./select-runtime-release";

type ReadListing = (token: string) => Promise<readonly unknown[]>;

/** The `name=value` lines a step appends to its outputs: the build, then the release as compact JSON. */
export async function describeRuntimeRelease(
  env: Readonly<Record<string, string | undefined>>,
  readListing: ReadListing = readReleaseListing,
): Promise<string> {
  const token = env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN must be set to look the release up");
  const { build, asset, sha256 } = selectRuntimeRelease(await readListing(token));
  return `llama_cpp_build=${build}\nllama_cpp_release=${JSON.stringify({ build, asset, sha256 })}\n`;
}
