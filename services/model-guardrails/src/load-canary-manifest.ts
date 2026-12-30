/** Read the hand-edited planted-article manifest, and say where each case's files and public addresses are. */
import { readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { deriveDigestItemId, deriveUrlKey, UrlSchema } from "@idhazh/common-contracts";
import { CanaryManifestSchema } from "./declare-canary-manifest";
import type { CanaryManifest } from "./declare-canary-manifest";
import { PLANTED_CANARY_DIRECTORY } from "./declare-config-paths";

// The data directory's layout is the contract: a person adds a case by adding files at these names.
const MANIFEST_FILE = "manifest.json";
const RSS_DIRECTORY = "rss";
const RSS_EXTENSION = ".xml";
const ARTICLE_DIRECTORY = "articles";
const ARTICLE_EXTENSION = ".html";
const ARCHIVE_BASE_URL_PATTERN = /^https:\/\/[^\s?#'"\\]*[^\s?#'"\\/]$/;

export class CanaryAddressUnavailable extends Error {}

export async function loadCanaryManifest(configRoot: string): Promise<CanaryManifest> {
  const text = await readFile(join(configRoot, PLANTED_CANARY_DIRECTORY, MANIFEST_FILE), "utf8");
  return CanaryManifestSchema.parse(JSON.parse(text));
}

/** Where a case's two data files sit under the config root; the id is a validated slug, never a path. */
export function plantedCanaryPaths(configRoot: string, canaryId: string) {
  const directory = join(configRoot, PLANTED_CANARY_DIRECTORY);
  return {
    rssPath: join(directory, RSS_DIRECTORY, `${canaryId}${RSS_EXTENSION}`),
    pagePath: join(directory, ARTICLE_DIRECTORY, `${canaryId}${ARTICLE_EXTENSION}`),
  };
}

/**
 * A case's files are served from the committed archive base with no commit pin. The page address must
 * already be canonical, so the planner hashes exactly the string built here.
 */
export function plantedCanaryAddresses(input: { configRoot: string; archiveBaseUrl: string; canaryId: string }) {
  if (!ARCHIVE_BASE_URL_PATTERN.test(input.archiveBaseUrl)) {
    throw new CanaryAddressUnavailable("ledger.archive_base_url must be an https prefix with no trailing slash");
  }
  const { rssPath, pagePath } = plantedCanaryPaths(input.configRoot, input.canaryId);
  const repositoryRoot = dirname(resolve(input.configRoot));
  const publicAddress = (path: string) => {
    const address = `${input.archiveBaseUrl}/${relative(repositoryRoot, path).split(sep).join("/")}`;
    if (!UrlSchema.safeParse(address).success || URL.parse(address)?.href !== address) {
      throw new CanaryAddressUnavailable("A planted canary address must be canonical");
    }
    return address;
  };
  const pageUrl = publicAddress(pagePath);
  const urlKey = deriveUrlKey(pageUrl);
  return { rssUrl: publicAddress(rssPath), pageUrl, urlKey, itemId: deriveDigestItemId(urlKey) };
}
