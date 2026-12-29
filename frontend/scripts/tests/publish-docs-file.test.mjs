import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { listPageFiles, publishPage, publishStylesheet } from '../publish-docs-file.ts';

const REPO_URL = 'https://repo.example';
const repo = new Set([
	'docs/architecture/a.md', 'docs/concepts/digest.md', 'services/x/src/select.ts',
	'frontend/src/styles/tokens.css', 'frontend/static/fonts/inter.woff2'
]);
const context = { repoUrl: REPO_URL, isRepoFile: (path) => repo.has(path) };
const PAGE = 'docs/concepts/topic/page.html';

const html = `<!doctype html><head>
<meta charset="utf-8">
<link rel="stylesheet" href="../../assets/docs-frame.css">
<script src="../../assets/frame.js"></script>
<script src="https://cdn.jsdelivr.net/npm/d3@7/dist/d3.min.js"></script>
</head><body><a href="../../architecture/a.md#why">why</a> <a href="next.html">next</a>
<script>const links = ['../digest.md', '../../../services/x/src/select.ts'];</script></body>`;

test('a published docs page opens Markdown and code on the repository, and keeps its page links', () => {
	const out = publishPage(html, PAGE, context);
	assert.ok(out.includes(`href="${REPO_URL}/blob/main/docs/architecture/a.md#why"`));
	assert.ok(out.includes(`'${REPO_URL}/blob/main/docs/concepts/digest.md'`));
	assert.ok(out.includes(`'${REPO_URL}/blob/main/services/x/src/select.ts'`));
	assert.ok(out.includes('href="next.html"'));
	assert.throws(() => publishPage(html.replace('a.md', 'gone.md'), PAGE, context), /names no file/);
});

test('a published docs page runs only scripts the site serves and its own inline ones', () => {
	const out = publishPage(html, PAGE, context);
	assert.ok(out.includes('src="../../assets/d3.min.js"'));
	assert.ok(!out.includes('cdn.jsdelivr.net'));
	const inline = "const links = ['https://repo.example/blob/main/docs/concepts/digest.md', 'https://repo.example/blob/main/services/x/src/select.ts'];";
	const hash = createHash('sha256').update(inline, 'utf8').digest('base64');
	assert.ok(out.includes(`script-src 'self' 'sha256-${hash}'`));
	assert.throws(
		() => publishPage(html.replace('cdn.jsdelivr.net/npm/d3@7', 'example.org'), PAGE, context),
		/serves no copy/
	);
});

test('a page names the files it loads from the repository', () => {
	assert.deepEqual(listPageFiles(html, PAGE), ['docs/assets/docs-frame.css', 'docs/assets/frame.js']);
});

test('a published stylesheet takes site styles beside it and fonts from the site root', () => {
	const css = "@import url('../../frontend/src/styles/tokens.css'); @font-face { src: url('../../frontend/static/fonts/inter.woff2'); }";
	assert.deepEqual(publishStylesheet(css, 'docs/assets/frame.css', context.isRepoFile), {
		css: "@import url('tokens.css'); @font-face { src: url('../../fonts/inter.woff2'); }",
		copies: [{ from: 'frontend/src/styles/tokens.css', to: 'docs/assets/tokens.css' }]
	});
});
