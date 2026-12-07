/** Match named or singleton downloads without examining the rest of the artifact tree. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { COUNCIL_DIRECTORY, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { optionalCouncilControlFile } from "./council-preparation-files";

const incoming = `${COUNCIL_DIRECTORY}/incoming`;

export async function locateCouncilDownloads(
  root: string, expected: ReadonlyMap<string, readonly string[]>,
) {
  const known = new Map<string, string>();
  async function directory(path: string) {
    const info = await lstat(join(root, path), { throwIfNoEntry: false });
    if (info !== undefined && !info.isDirectory()) throw new PreparedWorkRefused("Invalid Council download directory");
    return info !== undefined;
  }
  for (const folder of ["backend", "backend/var", COUNCIL_DIRECTORY, incoming]) {
    if (!await directory(folder)) return known;
  }
  let singleton: string | undefined;
  for (const [name, markers] of expected) {
    const base = `${incoming}/${name}`;
    if (await directory(base)) known.set(name, base);
    if ((await Promise.all(markers.map(marker => optionalCouncilControlFile(root, `${incoming}/${marker}`))))
      .some(file => file !== undefined)) {
      if (singleton !== undefined) throw new PreparedWorkRefused("Two Council downloads share a singleton location");
      singleton = name;
    }
  }
  if (singleton !== undefined) {
    if (known.size !== 0) throw new PreparedWorkRefused("Mixed Council download layouts");
    known.set(singleton, incoming);
  }
  return known;
}
