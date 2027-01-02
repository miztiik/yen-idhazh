/** Which files make up the docs on the site? The pages the docs' own list names, and what they load. */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { uiConfig } from '../src/lib/server/config';
import { REPO_ROOT } from '../src/lib/server/payload';
import { describeSite, listPageFiles, publishPage, publishStylesheet, VENDORED_SCRIPTS } from './publish-docs-file';
import { readMenuSettings } from './read-menu-settings';
import { renderSiteMenu } from './render-site-menu';

const PAGE_LIST = 'docs/assets/list-docs-pages.js';

// Line endings are read as the browser reads them, so an inline script's policy hash matches.
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8').replaceAll('\r\n', '\n');
const isRepoFile = (path: string) => statSync(join(REPO_ROOT, path), { throwIfNoEntry: false })?.isFile() ?? false;

function write(path: string, content: string | Uint8Array): void {
	const target = join('static', ...path.split('/'));
	mkdirSync(dirname(target), { recursive: true });
	writeFileSync(target, content);
}

rmSync(join('static', 'docs'), { recursive: true, force: true });

const listed = {} as { docsSections: { pages: { path: string }[] }[] };
new Function('globalThis', read(PAGE_LIST))(listed);
const pages = listed.docsSections.flatMap(section => section.pages.map(page => `docs/${page.path}`));
const { repo_url: repoUrl } = uiConfig();
const menu = renderSiteMenu('', readMenuSettings());

const loaded = new Set<string>();
for (const page of pages) {
	const html = read(page);
	for (const file of listPageFiles(html, page)) loaded.add(file);
	write(page, publishPage(html, page, { repoUrl, isRepoFile }));
}
for (const file of loaded) {
	if (!file.startsWith('docs/') || !isRepoFile(file)) throw new Error(`A docs page loads ${file}, which is not a docs file`);
	if (file.endsWith('.css')) {
		const { css, copies } = publishStylesheet(read(file), file, isRepoFile);
		write(file, css);
		for (const { from, to } of copies) write(to, read(from));
	} else {
		write(file, file === PAGE_LIST ? read(file) + describeSite(repoUrl, menu) : read(file));
	}
}
for (const { name, source } of Object.values(VENDORED_SCRIPTS)) {
	write(`docs/assets/${name}`, readFileSync(join('node_modules', source)));
	write(`docs/assets/${name}.LICENSE.txt`, readFileSync(join('node_modules', source.split('/')[0]!, 'LICENSE')));
}

console.log(`published docs: ${pages.length} page(s) and ${loaded.size} file(s) they load.`);
