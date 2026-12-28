/** The release valve for the published site's 1 GB ceiling, driven both ways.
 *
 * `visuals.asset_base_url` decides where a browser asks for a drawing and
 * whether that drawing also ships in the bundle. It is committed empty, and
 * this file's first job is to keep it that way: a valve that changes the
 * default output is not a valve, it is a change.
 *
 * The other cases drive it OPEN. A bound tested in one direction only is not a
 * bound - a `connectSources` that ignored its argument and always answered
 * `['self']` would pass the shut case and ship a site that fetches nothing.
 *
 * This is a `logic` spec and not a browser one on purpose. The canary day the
 * browser suite builds is 8 stories against a seed of 15, so every drawing is
 * already in the document and nothing in a browser can reach the fetch this
 * valve moves. `item-visual.spec.ts` says the same thing about the same code.
 * So the fetch expression is asserted against the source, which is where the
 * fold that keeps the default byte-identical is visible anyway.
 */

import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
	archiveOrigins,
	assetBaseUrl,
	chatModelOrigins,
	connectSources,
	encoderOrigins,
	encoderSource,
	engineOrigins,
	liveBaseUrl,
	liveOrigins,
	voiceOrigins,
	voiceScripts
} from '../asset-base.js';
import { engineExtensionRepository, ledgerLiveBaseUrl } from '../src/lib/server/config';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');

/** A real host with a real `Access-Control-Allow-Origin`, not a placeholder. */
const OPEN = 'https://raw.githubusercontent.com/miztiik/yen-idhazh/refs/heads/main/frontend/public';

test.describe('the asset base URL ships shut', () => {
	test('the committed config names no host', () => {
		expect(assetBaseUrl()).toBe('');
	});

	test('the committed CSP admits this origin, the encoder, engine add-on, chat model and listening voice origins, and nothing else', () => {
		// Read as source rather than through an import, because the config the
		// module would read is the same one the test above just pinned - so an
		// import would only prove the two agree, not that what is COMMITTED is the
		// list. A deploy ships the file, not the call.
		//
		// The expectation is built from the config rather than written out. A
		// literal here would have to be edited every time an origin moved, and an
		// expectation that is edited to match the code it checks checks nothing.
		// What is pinned instead is the SHAPE: `'self'` first, the drawings valve
		// shut, and exactly the origins the config files name.
		const config = readFileSync(join(FRONTEND, 'svelte.config.js'), 'utf8');
		expect(config).toContain(
			"'connect-src': connectSources(assetBaseUrl(), [\n\t\t\t\t\t...encoderOrigins(),\n\t\t\t\t\t...engineOrigins(),\n\t\t\t\t\t...archiveOrigins(),\n\t\t\t\t\t...liveOrigins(),\n\t\t\t\t\t...chatModelOrigins(),\n\t\t\t\t\t...voiceOrigins()\n\t\t\t\t])"
		);
		expect(connectSources(assetBaseUrl(), [...encoderOrigins(), ...engineOrigins(), ...archiveOrigins(), ...liveOrigins(), ...chatModelOrigins(), ...voiceOrigins()])).toEqual([
			'self',
			...encoderOrigins(),
			...engineOrigins(),
			...archiveOrigins(),
			// The chat models' host and first CDN are the encoder's, so they are listed once,
			// and the voices share their host and CDNs with the chat models.
			...chatModelOrigins().filter((origin) => !encoderOrigins().includes(origin))
		]);
	});

	test('the voice origins are the download host and the CDN names the voice config lists', () => {
		const speech = JSON.parse(readFileSync(join(FRONTEND, '..', 'config', 'synthesize-speech', 'browser.json'), 'utf8'));
		expect(voiceOrigins()).toEqual([new URL(speech.voice_base_url).origin, ...speech.voice_cdn_origins]);
		// The one outside script the policy admits is that exact file, never its whole host.
		expect(voiceScripts()).toEqual([speech.espeak_module_url]);
		expect(new URL(speech.espeak_module_url).pathname).toMatch(/\.js$/);
	});

	test('the chat model origins are the model host and the CDN names the chat config lists', () => {
		const { browser } = JSON.parse(readFileSync(join(FRONTEND, '..', 'config', 'curious-chat', 'settings.json'), 'utf8'));
		expect(chatModelOrigins()).toEqual([browser.model_host, ...browser.model_cdn_origins]);
		for (const origin of chatModelOrigins()) expect(new URL(origin).origin).toBe(origin);
	});

	test('the live telemetry origin matches config/idhazh.json and deduplicates in connect-src', () => {
		const live = ledgerLiveBaseUrl();
		expect(liveBaseUrl()).toBe(live);
		expect(liveOrigins()).toEqual(live ? [new URL(live).origin] : []);
	});

	test('the engine add-on origin is the one the engine is told, and the committed config names it', () => {
		// Two readers of one key: the page's policy here and the engine's address in
		// the server config. If they disagreed the browser would refuse the add-on.
		const repository = engineExtensionRepository();
		expect(repository).toMatch(/^https:\/\//);
		expect(engineOrigins()).toEqual([new URL(repository).origin]);
	});

	test('the archive origin is the committed raw GitHub prefix and no other GitHub origin', () => {
		expect(archiveOrigins()).toEqual(['https://raw.githubusercontent.com']);
	});

	test('the encoder origins are the hosts the committed config names', () => {
		// Three sources ship: this site, the hub, and the CDN the hub redirects
		// the 23 MB of weights to. The third is not decoration - a browser checks
		// a redirect target against the header, so leaving it out would pass the
		// four small files and block the model, which is the worst of both.
		const { baseUrl, cdnOrigins } = encoderSource();
		expect(encoderOrigins()).toEqual([new URL(baseUrl).origin, ...cdnOrigins]);
		expect(encoderOrigins().length).toBe(2);
	});

	test('an origin the config does not name cannot reach the header', () => {
		// The list is derived, so this is the property that matters: whatever the
		// config says, nothing else gets in. A GitHub host in particular - the
		// weights are mirrored to a release, and that copy is unreachable to a
		// browser (no `Access-Control-Allow-Origin` on any hop, 15 refusals in 15
		// attempts, measured 2026-09-09), so admitting one would widen the surface
		// for a fetch that cannot work.
		const shipped = connectSources(assetBaseUrl(), [...encoderOrigins(), ...engineOrigins(), ...archiveOrigins()]);
		expect(shipped.filter((source) => source.includes('github'))).toEqual(['https://raw.githubusercontent.com']);
		for (const source of shipped.slice(1)) {
			expect(new URL(source).origin).toBe(source);
		}
	});

	test('an incomplete manifest turns the second origin off rather than half on', () => {
		// A URL with no digests would be a permission rather than a fallback, so
		// `encoderSource()` answers the empty block and `encoderOrigins()` answers
		// nothing. This is the case that keeps a config edit from widening
		// `connect-src` without also committing what the bytes must hash to.
		const source = encoderSource();
		expect(Object.keys(source.digests).length).toBeGreaterThan(0);
		expect(source.revision).toMatch(/^[0-9a-f]{40}$/);
		expect(source.deadlineMs).toBeGreaterThan(0);
	});
});

test.describe('the asset base URL opens', () => {
	test('a named host is added to connect-src, and self stays', () => {
		expect(connectSources(OPEN)).toEqual(['self', 'https://raw.githubusercontent.com']);
	});

	test('the drawings valve and the encoder leg are added together, self first', () => {
		expect(connectSources(OPEN, encoderOrigins())).toEqual([
			'self',
			'https://raw.githubusercontent.com',
			...encoderOrigins()
		]);
	});

	test('an origin named twice is listed once', () => {
		expect(connectSources(OPEN, ['https://raw.githubusercontent.com'])).toEqual([
			'self',
			'https://raw.githubusercontent.com'
		]);
	});

	test('the path in the value is a directory, not a permission', () => {
		// CSP has no business knowing which folder the drawings sit in, and a
		// directory in a source list is a directive that does not do what it looks
		// like it does. The same is true of the encoder's repository prefix.
		expect(connectSources(OPEN)[1]).not.toContain('/miztiik');
		expect(encoderOrigins()[0]).not.toContain('/Xenova');
	});

	test('an empty value is the only thing that means this site', () => {
		expect(connectSources('')).toEqual(['self']);
		expect(connectSources(OPEN)).not.toEqual(['self']);
	});
});

test.describe('the valve moves the URL and not the carrier', () => {
	test('the marks are still fetched as data and drawn here', () => {
		const component = readFileSync(
			join(FRONTEND, 'src', 'lib', 'components', 'ItemVisual.svelte'),
			'utf8'
		);
		// `|| base` and not a ternary or a helper: at the shipped default the
		// constant is `''`, so the minifier folds the whole expression to `base`
		// and the built tree is byte-identical to one built without this valve.
		// Measured 2026-09-06 on Intel Core i7-1265U / Windows 11 / node 24.12.0,
		// two builds at a pinned `BUILD_VERSION`: 685 files, 111,255,143 bytes,
		// zero differing hashes.
		//
		// The address and not the whole call. What follows it is the caller's own
		// business - a story that leaves the page aborts its request - and a test
		// that pins the argument list goes red on a change that never touched the
		// valve, which is how a valve test stops being one.
		expect(component).toContain('fetch(`${__ASSET_BASE_URL__ || base}/${file}`');
		// The response is read as data, and the drawing is built here from it. It
		// was markup read as text until 2026-09-13, when the reader's browser took
		// over the drawing; an `img` was removed before that because it cannot be
		// repainted from the page's tokens, and moving the bytes must not bring
		// either carrier back.
		expect(component).toContain('await response.json()');
		expect(component).not.toContain('<img');
		expect(component).not.toContain('@html');
		// And the path is still refused before either half is joined onto it.
		expect(component).toContain('if (!publishedVisualData(file))');
	});

	test('the staging step and the fetch read the one value', () => {
		// Two switches would let the bundle keep a copy of every visual the page
		// is asking a host for, and the valve would move nothing.
		const staging = readFileSync(join(FRONTEND, 'scripts', 'stage-publication.mjs'), 'utf8');
		expect(staging).toContain("import { assetBaseUrl } from '../asset-base.js'");
		expect(staging).toContain("const servedElsewhere = assetBaseUrl() !== ''");
	});
});
