/** Extract sanitized article prose and access evidence from inert HTML. */
import { parseHTML } from "linkedom";
import { Defuddle } from "defuddle/node";
import type { HarvestObservation } from "./harvest-types";
import type { HarvestDiagnostics } from "@idhazh/common-contracts";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import type { ExtractionControls } from "./extraction-controls";
import type { ExtractionQuality } from "@idhazh/common-contracts";
import { measureExtractionQuality } from "./extraction-quality";
import { countWords } from "../count-article-words";
import { corroborateWords } from "./corroborated-words";
import { extractSemanticArticle } from "./semantic-extractor";
import { sanitizeDomText } from "./sanitize-dom";
import { measureArticleContent } from "./content-evidence";
import { assembleArticleConcealedText, measureNoConcealedText, measurePageConcealedText } from "./concealed-text-evidence";
import { decodeHtmlText } from "./decode-html-text";
import { countStyledHiddenWords } from "./measure-styled-hidden-words";
import type { ArticleContentEvidence } from "@idhazh/common-contracts";

export class ArticleExtractionError extends Error {
  constructor(readonly reason: "missing-document-root" | "dom-depth-exceeded") { super(reason); }
}

export function cleanText(raw: string): string {
  return sanitizeText(decodeHtmlText(raw)).replace(/\s+/gu, " ").trim();
}

function declaresPaywall(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(declaresPaywall);
  if (!value || typeof value !== "object") return false;
  if ("isAccessibleForFree" in value) {
    const access = value.isAccessibleForFree;
    if (access === false || (typeof access === "string" && access.trim().toLowerCase() === "false")) return true;
  }
  return Object.values(value).some(declaresPaywall);
}

function publisherMetadata(document: Document): { metadata: unknown[]; scripts: Element[]; malformed: boolean } {
  let malformed = false;
  const metadata: unknown[] = [];
  const scripts: Element[] = [];
  for (const script of document.querySelectorAll("script")) {
    if (script.getAttribute("type")?.toLowerCase() !== "application/ld+json") continue;
    let payload: unknown;
    try { payload = JSON.parse(script.textContent ?? ""); }
    catch (error) {
      if (error instanceof SyntaxError) {
        malformed = true;
        script.remove();
        continue;
      }
      throw error;
    }
    metadata.push(payload);
    scripts.push(script);
  }
  return { metadata, scripts, malformed };
}

// The structured-data keys that carry a whole article; schema.org's names, which cannot vary.
const STRUCTURED_PROSE = new Set(["articleBody", "text"]);

// Defuddle takes a structured-data article much longer than the page's own as the article, and no reader sees that
// data. The paywall and length checks read it first, so only the extraction loses it.
function removeStructuredProse(document: Document): void {
  const { metadata, scripts } = publisherMetadata(document);
  scripts.forEach((script, index) => {
    script.textContent = JSON.stringify(metadata[index], (key, value: unknown) => STRUCTURED_PROSE.has(key) ? undefined : value);
  });
}

type MetadataSources = ExtractionControls["semantic_fallback"]["title_sources"];

function metadataValues(document: Document, sources: MetadataSources): string[] {
  return sources.flatMap(source => [...document.querySelectorAll(source.selector)]
    .map(element => (source.attribute === null ? element.textContent : element.getAttribute(source.attribute)) ?? ""));
}

function readMetadata(document: Document, sources: MetadataSources): string | null {
  for (const raw of metadataValues(document, sources)) {
    const value = cleanText(raw);
    if (value) return value;
  }
  return null;
}

function paywallEvidence(document: Document, html: string, markers: readonly string[]): {
  paywall: HarvestObservation["paywall"]; paywall_evidence: HarvestObservation["paywall_evidence"];
  warnings: HarvestDiagnostics["warnings"];
  metadata: unknown[];
} {
  const { metadata, malformed } = publisherMetadata(document);
  const declared = metadata.some(declaresPaywall);
  const warnings: HarvestDiagnostics["warnings"] = malformed ? ["malformed-json-ld"] : [];
  if (declared) return { paywall: true, paywall_evidence: "json-ld", warnings, metadata };
  const normalized = html.replace(/\s+/gu, " ").toLowerCase();
  const compact = html.replace(/\s+/gu, "").toLowerCase();
  if (markers.some(marker => normalized.includes(marker.toLowerCase()) || compact.includes(marker.toLowerCase()))) {
    return { paywall: true, paywall_evidence: "configured-marker", warnings, metadata };
  }
  return { paywall: false, paywall_evidence: "none", warnings, metadata };
}

export async function extractArticle(html: string, configuredUrl: string, config: ExtractionControls) {
  if (!html.trim()) return {
    article_text: "", word_count: 0, author: null, page_title: null,
    paywall: false, paywall_evidence: "none" as const,
    warnings: [] as HarvestDiagnostics["warnings"],
    quality: null as ExtractionQuality | null,
    content_evidence: null as ArticleContentEvidence | null,
    concealed_text_evidence: measureNoConcealedText(),
  };
  try { return await extractDocument(html, configuredUrl, config); }
  catch (error) {
    if (error instanceof RangeError && /call stack|recursion/i.test(error.message)) {
      throw new ArticleExtractionError("dom-depth-exceeded");
    }
    throw error;
  }
}

function extractBody(document: Document, configuredUrl: string) {
  for (const node of document.querySelectorAll("script:not([type='application/ld+json']),style,template,noscript,iframe,object,embed")) node.remove();
  removeStructuredProse(document);
  sanitizeDomText(document);
  return Defuddle(document, configuredUrl, {
    markdown: true, useAsync: false,
    fetch: Object.assign(
      () => { throw new Error("DOM extraction must not request resources"); },
      { preconnect: () => { throw new Error("DOM extraction must not open connections"); } },
    ),
  });
}

async function extractDocument(html: string, configuredUrl: string, config: ExtractionControls) {
  const { document } = parseHTML(html);
  if (!document.documentElement) throw new ArticleExtractionError("missing-document-root");
  // Read before the extractor removes the style sheets.
  const styledHiddenWords = countStyledHiddenWords(document);
  const rawTitles = metadataValues(document, config.semantic_fallback.title_sources);
  const removable = new Set(config.semantic_fallback.remove_elements.length > 0
    ? document.querySelectorAll(config.semantic_fallback.remove_elements.join(",")) : []);
  const pageConcealedText = measurePageConcealedText(document, removable);
  const { metadata, ...paywall } = paywallEvidence(document, html, config.paywall_markers);
  if (styledHiddenWords >= config.report_styled_hidden_words) paywall.warnings.push("styled-hidden-text");
  const recovered = {
    page_title: readMetadata(document, config.semantic_fallback.title_sources),
    author: readMetadata(document, config.semantic_fallback.author_sources),
  };
  let corroborated: number | null = null;
  if (!paywall.paywall) {
    const corroborationDocument = parseHTML(html).document;
    publisherMetadata(corroborationDocument);
    corroborated = await corroborateWords(corroborationDocument, metadata, config.corroboration_min_words,
      async container => sanitizeText((await extractBody(parseHTML(container).document, configuredUrl)).content));
  }
  for (const node of document.querySelectorAll(".o-em-consent,.o-em-adblock")) node.remove();
  let extracted: Awaited<ReturnType<typeof extractBody>> | null = null;
  let primaryError: unknown;
  try { extracted = await extractBody(document, configuredUrl); }
  catch (error) {
    if (error instanceof RangeError) throw error;
    primaryError = error;
  }
  const concealed_text_evidence = assembleArticleConcealedText({
    page: pageConcealedText, markdown: extracted?.content ?? "", titles: [...rawTitles, extracted?.title ?? ""],
  });
  let markdown = extracted?.content ?? "";
  let text = sanitizeText(markdown);
  let words = countWords(text);
  if (primaryError !== undefined || words < config.min_source_words) {
    const fallback = extractSemanticArticle(html, config.semantic_fallback);
    const fallbackWords = fallback.article_text === text ? words : countWords(fallback.article_text);
    if (fallback.article_text && fallbackWords > words) {
      text = fallback.article_text;
      words = fallbackWords;
      markdown = fallback.markdown;
      paywall.warnings.push("semantic-dom-fallback");
    } else if (primaryError !== undefined) throw primaryError;
  }
  return {
    article_text: text,
    word_count: words,
    author: cleanText(extracted?.author ?? "") || recovered.author,
    page_title: cleanText(extracted?.title ?? "") || recovered.page_title,
    ...paywall,
    quality: text && !paywall.paywall ? measureExtractionQuality(text, words, corroborated, config) : null,
    content_evidence: text ? measureArticleContent(markdown, config.press_release_filter) : null,
    concealed_text_evidence,
  };
}
