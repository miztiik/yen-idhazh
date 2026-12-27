/** Which manifest does one supplied list of addresses become? */
import { dirname, join, resolve } from "node:path";
import { canonicaliseAddress } from "./canonicalise-address";
import { ReferenceManifestRowSchema } from "./declare-reference-rows";
import type { ReferenceLocalConfig } from "./declare-reference-rows";
import { findRegistrableDomain } from "./find-registrable-domain";
import { field, report } from "./format-report";
import type { Report } from "./format-report";
import { assignPublishers, hostOf } from "./name-publishers";
import { MANIFEST_FILE, readJson, readTextFile } from "./read-reference-files";
import { splitAddress } from "./split-address";
import { splitLines, trimText } from "./split-article-text";
import { writeReferenceCollection } from "./write-reference-collection";
import { pathUnder, sha256Hex } from "./write-reference-files";

export const MANIFEST_METADATA_FILE = "manifest.meta.json";

/** The accepted addresses and the refused lines, each with its 1-based line number. */
export function readUrlList(text: string): { accepted: [number, string][]; refused: [number, string][] } {
  const accepted: [number, string][] = [];
  const refused: [number, string][] = [];
  splitLines(text).forEach((line, index) => {
    const address = trimText(line);
    if (address === "") return;
    let usable = false;
    try {
      const parts = splitAddress(address);
      usable = (parts.scheme === "http" || parts.scheme === "https") && parts.netloc !== "";
    } catch {
      usable = false;
    }
    (usable ? accepted : refused).push([index + 1, address]);
  });
  return { accepted, refused };
}

/** Host to feed id, and null where more than one feed shares the host. */
export function feedsByHost(sources: unknown): Map<string, string | null> {
  const feeds = (sources as { feeds?: { id?: unknown; url?: unknown }[] }).feeds ?? [];
  const found = new Map<string, Set<string>>();
  for (const feed of feeds) {
    const url = String(feed.url ?? "");
    if (url === "") continue;
    const host = hostOf(url);
    found.set(host, (found.get(host) ?? new Set<string>()).add(String(feed.id)));
  }
  return new Map([...found].map(([host, ids]) => [host, ids.size === 1 ? [...ids][0]! : null]));
}

export async function importReferenceUrls(input: {
  root: string; datasetDir: string; local: ReferenceLocalConfig; sourcesPath: string;
}): Promise<Report> {
  const inputPath = resolve(input.root, input.local.input_file);
  const text = await readTextFile(inputPath);
  const { accepted, refused } = readUrlList(text);
  if (refused.length > 0) {
    return report([
      `${refused.length} line(s) hold no usable address, so no manifest was written:`,
      ...refused.slice(0, 20).map(([line, address]) => `  line ${line}: ${[...address].slice(0, 120).join("")}`),
    ], 1);
  }
  const canonical = new Map(accepted.map(([, address]) => [address, canonicaliseAddress(address)]));
  const selection = input.local.selection;
  const { keys, lengthened } = assignPublishers(
    [...canonical.values()], new Set(selection.generic_host_labels), selection.publisher_disambiguation,
  );
  const declared = feedsByHost(await readJson(input.sourcesPath));
  const rows = accepted.map(([line, address]) => {
    const canonicalUrl = canonical.get(address)!;
    const host = hostOf(canonicalUrl);
    return ReferenceManifestRowSchema.parse({
      source_line: line,
      source_url: address,
      canonical_url: canonicalUrl,
      url_key: sha256Hex(canonicalUrl),
      source_domain: findRegistrableDomain(canonicalUrl),
      host,
      publisher: keys.get(host),
      source_id: declared.get(host) ?? null,
    });
  });
  const lines = splitLines(await readTextFile(inputPath));
  const manifestPath = join(input.datasetDir, MANIFEST_FILE);
  const { meta } = await writeReferenceCollection({
    root: input.root, phase: "import", inputPath, outputPath: manifestPath,
    metadataPath: join(dirname(manifestPath), MANIFEST_METADATA_FILE), rows, rowSchema: ReferenceManifestRowSchema,
    settings: input.local, lengthened,
    totals: written => {
      const unique = new Set(written.map(row => row.url_key)).size;
      return {
        import_totals: {
          input_lines: lines.length,
          blank_lines: lines.filter(line => trimText(line) === "").length,
          valid_urls: written.length,
          unique_urls: unique,
          equivalent_urls: written.length - unique,
          invalid_lines: 0,
          unassigned_vertical: written.filter(row => row.vertical === null).length,
        },
      };
    },
  });
  const totals = meta.import_totals!;
  return report([
    field("manifest", pathUnder(input.root, manifestPath)),
    field("rows", totals.valid_urls),
    field("unique identities", totals.unique_urls),
    field("equivalent addresses", totals.equivalent_urls),
    field("registered domains", Object.keys(meta.domains).length),
    field("hosts", Object.keys(meta.hosts).length),
    field("publishers", Object.keys(meta.publishers).length),
    field("publisher keys lengthened", Object.keys(lengthened).length),
    field("rows with no vertical", totals.unassigned_vertical),
  ]);
}
