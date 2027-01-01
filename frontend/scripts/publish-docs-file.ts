/** What changes in one docs file when the site serves it? */
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

/** Third-party scripts a docs page loads from a checkout, and the package file the site serves instead. */
export const VENDORED_SCRIPTS: Readonly<Record<string, { name: string; source: string }>> = {
	'https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js': { name: 'd3.min.js', source: 'd3/dist/d3.min.js' }
};

export interface PublishContext {
	/** The repository's web address, where a reader opens Markdown and code. */
	repoUrl: string;
	/** Whether a repository-relative path names a file. */
	isRepoFile: (path: string) => boolean;
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
// A quoted path to Markdown or code, in the markup or in a page's own script.
const SOURCE_LINK = /(["'])((?:\.{1,2}\/)*[\w./-]+?\.(?:md|ts))(#[\w-]*)?\1/g;
const SCRIPT_SRC = /(<script\b[^>]*?\bsrc=")([^"]+)(")/g;
const STYLESHEET = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g;
const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
const CHARSET = '<meta charset="utf-8">';

/** The stylesheets and scripts a page loads from the repository, as repository paths. */
export function listPageFiles(html: string, page: string): string[] {
	const refs = [...html.matchAll(STYLESHEET), ...html.matchAll(SCRIPT_SRC)].map(found => found[2] ?? found[1]!);
	return refs.filter(ref => !EXTERNAL.test(ref)).map(ref => posix.join(posix.dirname(page), ref));
}

/** The page the site serves: its own copy of each script, links that resolve, and a content policy. */
export function publishPage(html: string, page: string, { repoUrl, isRepoFile }: PublishContext): string {
	const folder = posix.dirname(page);
	const out = html
		.replace(SCRIPT_SRC, (whole, open: string, src: string, close: string) => {
			if (!EXTERNAL.test(src)) return whole;
			const vendored = VENDORED_SCRIPTS[src];
			if (!vendored) throw new Error(`${page}: the site serves no copy of ${src}`);
			return open + posix.relative(folder, `docs/assets/${vendored.name}`) + close;
		})
		.replace(SOURCE_LINK, (_, quote: string, path: string, anchor = '') => {
			const target = posix.join(folder, path);
			if (!isRepoFile(target)) throw new Error(`${page}: ${path} names no file`);
			return `${quote}${repoUrl}/blob/main/${target}${anchor}${quote}`;
		});
	if (!out.includes(CHARSET)) throw new Error(`${page}: no ${CHARSET} to put the policy after`);
	const icon = `<link rel="icon" href="${posix.relative(folder, 'favicon.svg')}" type="image/svg+xml">`;
	return out.replace(CHARSET, `${CHARSET}\n\t<meta http-equiv="Content-Security-Policy" content="${policyFor(out)}">\n\t${icon}`);
}

// Only this site's files and the page's own inline scripts run, and nothing is fetched elsewhere.
function policyFor(html: string): string {
	const hashes = [...html.matchAll(INLINE_SCRIPT)]
		.map(([, body]) => `'sha256-${createHash('sha256').update(body!, 'utf8').digest('base64')}'`);
	return [
		"default-src 'none'", ["script-src 'self'", ...hashes].join(' '), "style-src 'self' 'unsafe-inline'",
		"img-src 'self' data:", "font-src 'self'", "base-uri 'none'", "form-action 'none'"
	].join('; ');
}

/**
 * The stylesheet the site serves. A file under `frontend/static/` is already at the site's root; any
 * other file outside `docs/` is copied beside the stylesheet.
 */
export function publishStylesheet(
	css: string, sheet: string, isRepoFile: PublishContext['isRepoFile']
): { css: string; copies: { from: string; to: string }[] } {
	const folder = posix.dirname(sheet);
	const copies: { from: string; to: string }[] = [];
	const rewritten = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, quote: string, ref: string) => {
		if (EXTERNAL.test(ref)) return whole;
		const target = posix.join(folder, ref);
		if (target.startsWith('docs/')) return whole;
		if (!isRepoFile(target)) throw new Error(`${sheet}: ${ref} names no file`);
		let served = target.replace(/^frontend\/static\//, '');
		if (served === target) {
			served = `${folder}/${posix.basename(target)}`;
			copies.push({ from: target, to: served });
		}
		return `url(${quote}${posix.relative(folder, served)}${quote})`;
	});
	return { css: rewritten, copies };
}

/** Appended to the page list, so the frame links back to the site around it. */
export const describeSite = (repoUrl: string, chatName: string | null) =>
	`\nglobalThis.docsSite = Object.freeze(${JSON.stringify({ home: '../', source: repoUrl, chat: chatName })});\n`;
