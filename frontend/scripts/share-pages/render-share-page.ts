/** What HTML does a share page serve, so a chat app draws a preview and a person lands on the story? */
import escapeHtml from 'escape-html';

export const REDIRECT_SCRIPT_NAME = 'go-to-story.js';

/** An external script rather than a meta refresh: a chat app follows a meta refresh away from these tags. */
export const REDIRECT_SCRIPT = `const story = document.querySelector('a[data-story]');
if (story) location.replace(story.href);
`;

export interface SharePage {
	siteName: string;
	title: string;
	description: string;
	/** Absolute; also the canonical address, because the story page carries no preview tags. */
	shareUrl: string;
	image: { url: string; width: number; height: number };
	storyPath: string;
	scriptPath: string;
	iconPath: string;
	colors: { background: string; text: string; accent: string };
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The summary cut at a word boundary to at most `maxChars`, ellipsis included. */
export function clipDescription(summary: string, maxChars: number): string {
	const text = collapse(summary);
	if (text.length <= maxChars) return text;
	let kept = '';
	for (const { segment } of new Intl.Segmenter('en', { granularity: 'word' }).segment(text)) {
		if (kept.length + segment.length > maxChars - 3) break;
		kept += segment;
	}
	const trimmed = kept.replace(/[\s,;:.-]+$/, '') || Array.from(text).slice(0, maxChars - 3).join('');
	return `${trimmed}...`;
}

/** Every value is escaped here; the title and description are fetched text (Guardrail #11). */
export function renderSharePage(page: SharePage): string {
	const site = escapeHtml(page.siteName);
	const title = escapeHtml(collapse(page.title));
	const description = escapeHtml(page.description);
	const url = escapeHtml(page.shareUrl);
	const { background, text, accent } = page.colors;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="content-security-policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - ${site}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${site}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${escapeHtml(page.image.url)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${page.image.width}">
<meta property="og:image:height" content="${page.image.height}">
<meta property="og:image:alt" content="${title}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${escapeHtml(page.iconPath)}" type="image/svg+xml">
<style>body{margin:0;padding:2rem;font:1rem/1.5 system-ui,sans-serif;background:${escapeHtml(background)};color:${escapeHtml(text)}}a{color:${escapeHtml(accent)}}</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p><a data-story href="${escapeHtml(page.storyPath)}">Read this story on ${site}</a></p>
</main>
<script src="${escapeHtml(page.scriptPath)}"></script>
</body>
</html>
`;
}
