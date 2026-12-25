/** What does the runner's event file say, when it is small enough to read? */

// Only a manual dispatch carries a selection, so the file is read for that and for nothing else. The bound is
// one byte past the limit, so a file over it is seen to be over without being read whole. A file that is absent,
// unreadable, over the limit or not UTF-8 says nothing, and the caller decides what a selection that is missing means.
export async function readGardenerEventFile(path: string | undefined, maxBytes: number): Promise<string | undefined> {
  if (path === undefined) return undefined;
  try {
    const bytes = await Bun.file(path).slice(0, maxBytes + 1).bytes();
    return bytes.byteLength > maxBytes ? undefined : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
