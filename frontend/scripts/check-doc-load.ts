/** What do the named pages owe the documentation standard, and what numbers does each one carry?
 *
 * The standard has two halves and they need opposite treatment. Its three tests -
 * split, merge, delete - are judgement, so this tool hands them numbers and no
 * verdict: no column here is a threshold, and the standard deliberately gives no
 * page a maximum length, because a line limit is met by starting a second file.
 * Its required elements have one correct answer each, so those are reported as
 * faults rather than as measurements, and only for pages under `docs/`.
 *
 * Nothing here fails a build. The standard has no doc gate, for the same reason
 * it has no length limit, and a fault printed beside the page that carries it is
 * what the rule was ever going to get.
 *
 * Name every Markdown page a change touched, a plan included. No CI job runs
 * this tool, so run it from the repository root before and after the change:
 *
 *   node frontend/scripts/check-doc-load.ts docs/concepts/config.md
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const STANDARD = 'docs/reference/documentation-structure.md';
/** A section a later one corrects reads like one of these. A hit is a candidate. */
const SUPERSEDED = /\b(superseded|retracted|withdrawn|corrected 20|was wrong|until 20\d\d-\d\d|no longer (?:true|holds|applies))/i;
const LINK = /\]\(([^)\s]+\.md)[)#]/g;
/** A link that names a section. A file that still exists proves nothing about the heading somebody meant. */
const ANCHORED = /\]\(([^)\s#]+\.md)#([^)\s]+)\)/g;
/** A target that opens with a scheme is an address on another site, which this tool never reads.
 * A scheme is two characters at least, so a drive such as `C:` is still judged as a path. */
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]+:/;
/** GitHub's anchor rule: lowercase, drop all but word characters, spaces and hyphens, hyphenate the spaces. */
const NOT_IN_ANCHOR = /[^\p{L}\p{N}_\s-]/gu;
/** A reader prices staleness from the stamp, so a date nobody can compare is the same as no date. */
const STAMP = /^\*\*Last Updated\*\*:\s*\d{4}-\d{2}-\d{2}\s*$/;
const STAMP_WITHIN = 5;
const HEADINGS = `  ${'page'.padEnd(52)} ${'~tok'.padStart(6)} ${'h2'.padStart(4)} ${'top h2'.padStart(7)} ${'from'.padStart(5)} ${'super'.padStart(6)}`;

export type DocRow = {
	tokens: number; name: string; h2: number; topShare: number; from: number; superseded: number;
};

const length = (text: string): number => [...text].length;
const compare = <T extends string | number>(left: T, right: T): number => left < right ? -1 : left > right ? 1 : 0;

function readPage(path: string): string {
	return readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');
}

/** The stored spelling of an existing path, or the path resolved as written when nothing is there. */
function canonical(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}

/** Does this path exist, spelled exactly like this? Resolves one address and lists nothing. */
function isThere(target: string): boolean {
	try {
		return basename(realpathSync.native(target)) === basename(target);
	} catch {
		return false;
	}
}

/** The lines that are Markdown. A `# ` inside a shell block is a comment. */
function prose(text: string): string[] {
	const lines: string[] = [];
	let fence = false;
	for (const line of text.split('\n')) {
		if (line.startsWith('```')) fence = !fence;
		else if (!fence) lines.push(line);
	}
	return lines;
}

export function namesAPageHere(href: string): boolean {
	return !href.includes('<') && !SCHEME.test(href);
}

export function anchorsOf(text: string): Set<string> {
	const anchors = new Set<string>();
	for (const line of prose(text)) {
		if (!line.startsWith('#')) continue;
		const heading = line.replace(/^#+/, '').trim();
		if (heading) anchors.add(heading.toLowerCase().replace(NOT_IN_ANCHOR, '').trim().replace(/\s+/g, '-'));
	}
	return anchors;
}

function sections(text: string): [string, string][] {
	const found: [string, string][] = [];
	let title: string | null = null;
	let body: string[] = [];
	let fence = false;
	for (const line of text.split('\n')) {
		if (line.startsWith('```')) fence = !fence;
		if (!fence && line.startsWith('## ')) {
			if (title !== null) found.push([title, body.join('\n')]);
			title = line.slice(3).trim();
			body = [];
		} else if (title !== null) body.push(line);
	}
	if (title !== null) found.push([title, body.join('\n')]);
	return found;
}

/** Existing named Markdown pages inside the repository; anything else named is skipped. */
function pagesUnder(root: string, named: readonly string[]): string[] {
	const pages: string[] = [];
	for (const name of [...new Set(named)].sort()) {
		const path = canonical(resolve(root, name));
		const inside = relative(root, path);
		const isPage = extname(path) === '.md' && statSync(path, { throwIfNoEntry: false })?.isFile();
		if (isPage && inside && !inside.startsWith(`..${sep}`) && inside !== '..' && !isAbsolute(inside)) pages.push(path);
	}
	return pages;
}

const posix = (root: string, path: string): string => relative(root, path).replaceAll('\\', '/');

/** Python rounds a half to the even neighbour, and the shares below keep that reading. */
function roundHalfEven(value: number): number {
	const floor = Math.floor(value);
	const rest = value - floor;
	return rest > 0.5 || (rest === 0.5 && floor % 2 === 1) ? floor + 1 : floor;
}

/** Named pages and links between those pages, heaviest first. */
export function measureDocPages(repository: string, named: readonly string[]): DocRow[] {
	const root = canonical(repository);
	const pages = pagesUnder(root, named);
	const text = new Map(pages.map((page) => [page, readPage(page)]));
	const inbound = new Map(pages.map((page) => [page, new Set<string>()]));
	for (const [source, body] of text) {
		for (const [, href] of body.matchAll(LINK)) {
			if (!namesAPageHere(href!)) continue;
			const target = canonical(resolve(dirname(source), href!));
			if (target !== source) inbound.get(target)?.add(source);
		}
	}
	const rows = pages.map((page) => {
		const body = text.get(page)!;
		const found = sections(body);
		const biggest = Math.max(0, ...found.map(([, section]) => length(section)));
		return {
			tokens: Math.floor(length(body) / 4), name: posix(root, page), h2: found.length,
			topShare: roundHalfEven(100 * biggest / Math.max(length(body), 1)), from: inbound.get(page)!.size,
			superseded: found.filter(([, section]) => SUPERSEDED.test(section)).length
		};
	});
	return rows.sort((left, right) => compare(right.tokens, left.tokens) || compare(right.name, left.name)
		|| compare(right.h2, left.h2) || compare(right.topShare, left.topShare)
		|| compare(right.from, left.from) || compare(right.superseded, left.superseded));
}

/** Named pages under `docs/` that lack something the standard requires of the tree it organises.
 * Each fault leaves a reader with no date, no way out of the page, or a heading a link cannot reach. */
export function findDocFaults(repository: string, named: readonly string[]): Map<string, string[]> {
	const root = canonical(repository);
	const pages = pagesUnder(root, named).filter((page) => posix(root, page).startsWith('docs/'));
	const text = new Map(pages.map((page) => [page, readPage(page)]));
	const anchors = new Map([...text].map(([page, body]) => [page, anchorsOf(body)]));
	const faults = new Map<string, string[]>();
	for (const page of pages) {
		const name = posix(root, page);
		const body = text.get(page)!;
		const found: string[] = [];
		const titles = prose(body).filter((line) => line.startsWith('# ')).length;
		if (titles !== 1) found.push(`${titles} H1 titles, and the standard asks for exactly one`);
		if (!body.split('\n').slice(0, STAMP_WITHIN).some((line) => STAMP.test(line))) {
			found.push(`no **Last Updated**: YYYY-MM-DD in the first ${STAMP_WITHIN} lines`);
		}
		if (!prose(body).some((line) => line.toLowerCase().startsWith('## see also'))) {
			found.push('no "## See also", so the page is a dead end');
		} else {
			const at = body.indexOf('## See also');
			const after = at < 0 ? body : body.slice(at + '## See also'.length);
			if (!after.match(LINK)) found.push('"## See also" carries no link, which is the same dead end');
		}
		if (name.split('/').length > 4) found.push('nested past docs/<tier>/<topic>/<file>.md, so it is two topics');
		const odd = [...new Set([...body].filter((character) => character.codePointAt(0)! > 127))].sort();
		if (odd.length) {
			const shown = odd.slice(0, 4).map((character) =>
				`U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ');
			found.push(`${odd.length} non-ASCII characters, first: ${shown}`);
		}
		for (const href of [...new Set([...body.matchAll(LINK)].map((match) => match[1]!))].sort()) {
			if (namesAPageHere(href) && !isThere(`${dirname(page)}${sep}${href}`)) {
				found.push(`links to a page that is not there: ${href}`);
			}
		}
		const anchored = new Map([...body.matchAll(ANCHORED)].map((match) => [`${match[1]}#${match[2]}`, match]));
		for (const [link, [, href, fragment]] of [...anchored].sort(([left], [right]) => compare(left, right))) {
			if (!namesAPageHere(href!)) continue;
			const raw = `${dirname(page)}${sep}${href}`;
			const target = canonical(resolve(dirname(page), href!));
			if (!anchors.has(target) && isThere(raw)) anchors.set(target, anchorsOf(readPage(target)));
			if (anchors.has(target) && !anchors.get(target)!.has(fragment!)) {
				found.push(`links to a section that is not there: ${link}`);
			}
		}
		if (found.length) faults.set(name, found);
	}
	return faults;
}

/** The report for one change, or nothing when it names no page. */
export function reportDocLoad(repository: string, named: readonly string[]): string[] {
	const rows = measureDocPages(repository, named);
	if (!rows.length) return [];
	const lines = [
		`The standard is ${STANDARD}.`,
		'This tool measures. It decides nothing, and no number below is a threshold.\n',
		'PAGES THIS CHANGE TOUCHED',
		HEADINGS,
		...rows.map((row) => `  ${row.name.padEnd(52)} ${row.tokens.toLocaleString('en-US').padStart(6)} ${String(row.h2).padStart(4)} ${`${row.topShare}%`.padStart(7)} ${String(row.from).padStart(5)} ${String(row.superseded).padStart(6)}`),
		'\n  top h2  the largest section as a share of the page. A section holding most',
		'          of a page usually holds several answers - open it and apply the',
		'          SPLIT TEST: can you act on one section without another?',
		'  from    links from other named pages only, not from the whole repository.',
		'          This count cannot prove that a page has no other inbound links.',
		'  super   sections saying a later one corrects them. Each is a DELETE TEST',
		'          candidate, never a verdict: keep the correction whose trap a',
		'          reader can still walk into, cut the one the correction closed.',
		`\nRead the three tests in full at ${STANDARD}.`,
		'\nREQUIRED ELEMENTS - one correct answer each, so these are faults not numbers'
	];
	const faults = findDocFaults(repository, named);
	if (!faults.size) lines.push('  Every page you touched under docs/ carries all of them.');
	else {
		for (const [name, found] of [...faults].sort(([left], [right]) => compare(left, right))) {
			lines.push(`  ${name}`, ...found.map((fault) => `      ${fault}`));
		}
		lines.push('\n  Nothing here fails a build. The standard has no doc gate, for the same',
			'  reason it sets no page length: a count is met by starting a second file.');
	}
	lines.push('\nThe page you add to pays first. Apply the SPLIT TEST to any page above',
		'that already answers two questions; one addition buys at most one cut.');
	return lines;
}

function main(args: string[]): number {
	const usage = 'usage: check-doc-load.ts PATH [PATH ...]';
	let named: string[];
	try {
		const { values, positionals } = parseArgs({ args, allowPositionals: true,
			options: { help: { type: 'boolean', short: 'h', default: false } } });
		if (values.help) {
			console.log(`${usage}\n\nMeasure the named Markdown pages against ${STANDARD}.`);
			return 0;
		}
		named = positionals;
	} catch (error) {
		console.error(`${usage}\n${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	if (!named.length) {
		console.error(`${usage}\nName at least one page.`);
		return 2;
	}
	for (const line of reportDocLoad(process.cwd(), named)) console.log(line);
	return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	process.exitCode = main(process.argv.slice(2));
}
