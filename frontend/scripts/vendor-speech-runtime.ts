/** How is the browser voice runtime copied from its publisher into this repository? */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const REPO = 'mesmertech/mesm-tts';
const OUT = join('src', 'lib', 'speech', 'vendor', 'mesm-tts');
// The four voices' engine and sentence joiner, and the compact phonemizer that replaces their 4 MB lexicon.
const FILES: Record<string, string> = {
	'web/pv/engine/pdn.mjs': 'engine/pdn.mjs',
	'web/pv/flow.mjs': 'flow.mjs',
	'web/v3/frontend/plx2.mjs': 'frontend/plx2.mjs',
	'web/v3/frontend/misaki_lite.mjs': 'frontend/misaki_lite.mjs',
	'web/v3/frontend/tokenizer.mjs': 'frontend/tokenizer.mjs',
	'web/v3/frontend/espeak_chain.mjs': 'frontend/espeak_chain.mjs',
	'web/v3/frontend/misaki.js': 'frontend/misaki.js',
	LICENSE: 'LICENSE',
	NOTICE: 'NOTICE'
};

async function download(url: string): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
	return response.text();
}

// Repository text is ASCII; the IPA letters in string and regex literals read the same once escaped.
const toAscii = (text: string) =>
	text.replace(/[^\x00-\x7f]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);

function save(path: string, text: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, toAscii(text).replace(/\r\n/g, '\n'));
}

const { sha } = JSON.parse(await download(`https://huggingface.co/api/models/${REPO}/revision/main`)) as { sha: string };
const source = `https://huggingface.co/${REPO}/resolve/${sha}`;
for (const [from, to] of Object.entries(FILES)) save(join(OUT, to), await download(`${source}/${from}`));
save(join(OUT, 'PROVENANCE.md'), `# Browser voice runtime

Copied from [${REPO}](https://huggingface.co/${REPO}) at commit \`${sha}\`,
Apache-2.0 (see LICENSE and NOTICE). Sources: \`web/pv/\` (engine and sentence
joiner) and \`web/v3/frontend/\` (phonemizer). The only change: non-ASCII
characters are written as \\uXXXX escapes. Voice, lexicon and WebAssembly files
are not copied; the browser downloads them from the publisher.

Refresh with \`node scripts/vendor-speech-runtime.ts\` from \`frontend/\`.
`);
console.log(`vendored ${Object.keys(FILES).length} files from ${REPO}@${sha.slice(0, 10)}`);
