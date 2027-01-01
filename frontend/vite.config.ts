import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import council from '../config/llm_council.json';
import { assetBaseUrl, encoderSource } from './asset-base.js';
import { SHARED_PACKAGES } from './shared-packages.js';
import { ONNX_RUNTIME_GPU_FILES } from './src/lib/assist/onnx-runtime';
import { assistConfig, browserSpeechConfig, chartConfig, consoleConfig, engineExtensionRepository, explorerConfig, feedNewsrooms, frameConfig, iconsConfig, ledgerArchiveBaseUrl, ledgerLiveBaseUrl, ledgerLiveMaxTailDays, operationsCorpusConfig, operationsGardenerConfig, readerPaletteCounts, routeConsoles, thinkleSettings, uiConfig } from './src/lib/server/config';
import { queryEngineAssetModule } from './scripts/query-engine-assets';
import { trialLedgerSources } from './scripts/trial-ledger-sources';

const chart = chartConfig();
const consoleKnobs = consoleConfig();
const browserSpeech = browserSpeechConfig();

/** The commit being built, so a saved file names the code that made it; null outside a git checkout. */
function readAppCommit(): string | null {
	try {
		return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	} catch {
		return null;
	}
}
// From the `onnxruntime-web` the installed Transformers.js depends on, so the two always match.
const fromLibrary = createRequire(createRequire(import.meta.url).resolve('@huggingface/transformers'));
const onnxRuntimeFile = (name: string) => fromLibrary.resolve(`onnxruntime-web/${name}`);

function validDate(year: string, month: string, day: string): boolean {
	const date = `${year}-${month}-${day}`;
	const instant = new Date(`${date}T00:00:00Z`);
	return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === date;
}

function localSpeechLab(): Plugin {
	return {
		name: 'local-speech-lab',
		enforce: 'pre',
		configureServer(server) {
			server.middlewares.use(async (request, response, next) => {
				const address = new URL(request.url ?? '/', 'http://local.invalid');
				if (address.pathname === '/speech-lab.html') {
					try {
						const source = readFileSync(new URL('./speech-lab.html', import.meta.url), 'utf8');
						const html = await server.transformIndexHtml(
							`${address.pathname}${address.search}`,
							source
						);
						response.statusCode = 200;
						response.setHeader('content-type', 'text/html; charset=utf-8');
						response.end(html);
					} catch (error) {
						next(error);
					}
					return;
				}
				const base = browserSpeech?.digest_base_url;
				const match = base === undefined
					? null
					: new RegExp(
						`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` +
						`\\/(\\d{4})\\/(\\d{2})\\/(\\d{2})\\/digest\\.json$`
					).exec(address.pathname);
				if (match === null) {
					next();
					return;
				}
				const [, year, month, day] = match;
				if (!validDate(year, month, day)) {
					response.statusCode = 400;
					response.end('invalid UTC date');
					return;
				}
				try {
					const digest = readFileSync(
						new URL(`./public/digest/${year}/${month}/${day}/digest.json`, import.meta.url)
					);
					response.statusCode = 200;
					response.setHeader('content-type', 'application/json; charset=utf-8');
					response.end(digest);
				} catch (error) {
					if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
						response.statusCode = 404;
						response.end('digest not found');
						return;
					}
					next(error);
				}
			});
		}
	};
}

export default defineConfig({
	plugins: [localSpeechLab(), tailwindcss(), sveltekit(), queryEngineAssetModule()],
	resolve: {
		dedupe: SHARED_PACKAGES,
		// The chat worker imports these with `?url`: the runtime with WebGPU, at the version the library was built against.
		alias: [
			{ find: /^#onnx-gpu-mjs/, replacement: onnxRuntimeFile(ONNX_RUNTIME_GPU_FILES.mjs) },
			{ find: /^#onnx-gpu-wasm/, replacement: onnxRuntimeFile(ONNX_RUNTIME_GPU_FILES.wasm) }
		]
	},
	// The chat worker splits its code, which only an ES module worker can.
	worker: { format: 'es' },
	define: {
		__APP_COMMIT__: JSON.stringify(readAppCommit()),
		// Where a drawing is asked for. A build-time constant and not a fetch,
		// because it cannot change between builds and a reader should not spend a
		// round trip learning it (docs/concepts/config.md, "Build-time config
		// versus shipped config"). At the shipped default it is the empty string,
		// so `__ASSET_BASE_URL__ || base` folds away and the bundle is unchanged.
		__ASSET_BASE_URL__: JSON.stringify(assetBaseUrl()),
		// The knobs the published surface draws itself from.
		//
		// **The root layout hands these to every page and it is a universal load,
		// so it cannot open `config/` itself.** A universal module may not import
		// `$lib/server/`, and the reason the layout is one is written beside its own
		// `load`. The same doc that owns the config names the answer: a knob a
		// surface genuinely needs is imported into the bundle at build time, never
		// fetched at read time, because it cannot change between builds and a round
		// trip on the first paint buys nothing. Copying `config/` into the published
		// tree was weighed there and refused - two copies of one file, free to drift.
		//
		// This is `uiConfig()` itself rather than a second merge written here, so
		// the three layers, the defaults and the build-only keys it strips all stay
		// in the one module that owns them (Guardrail #6).
		__UI_CONFIG__: JSON.stringify(uiConfig()),
		// The reading player's voices and knobs, and the local speech lab's.
		__BROWSER_SPEECH__: JSON.stringify(browserSpeech),
		// What on-device search reads, keeps and shows.
		//
		// The archive gets these through its own `load`, which is a server load
		// because that route is prerendered. A reading route is not: one shell
		// answers every dated URL and its load is universal, so there is no server
		// reader on it at all. Putting them on the root layout instead would inline
		// four numbers into every prerendered document on the site, `/404` among
		// them, for two surfaces that use them - so they ride as a define and land
		// only in the chunk that opens them.
		//
		// `assistConfig()` itself rather than a second merge written here, so the
		// keep-list that decides what a browser may see stays in the one module that
		// owns it (Guardrail #6).
		__ASSIST_CONFIG__: JSON.stringify(assistConfig()),
		// Where the encoder comes from when our own origin cannot serve it, and the
		// SHA-256 of every file the browser will accept.
		//
		// A build-time constant for the same reason as the two above, and for one
		// more that is specific to this value: a manifest a page FETCHED could be
		// answered by whoever answered the fetch, which is the thing it exists to
		// guard against. Baked into the bundle, it is as trustworthy as the bundle.
		//
		// It rides in the `/archive/` route's chunk rather than the prerendered
		// document, because only `assist/loader.ts` reads it. That keeps roughly 600
		// bytes of hex out of the page-weight ceiling the archive document is
		// measured against, and out of its `__data.json` twin.
		__ENCODER_SOURCE__: JSON.stringify(encoderSource()),
		// Where the query engine downloads its add-ons; `connect-src` admits the same origin.
		__ENGINE_EXTENSION_REPOSITORY__: JSON.stringify(engineExtensionRepository()),
		// Where Records reads older packed ledgers; the page fetches whole files and hands buffers to the engine.
		__ARCHIVE_BASE_URL__: JSON.stringify(ledgerArchiveBaseUrl()),
		// Where Data explorer reads uncompacted live telemetry snapshots; empty disables live reads.
		__LIVE_BASE_URL__: JSON.stringify(ledgerLiveBaseUrl()),
		__LIVE_MAX_TAIL_DAYS__: JSON.stringify(ledgerLiveMaxTailDays()),
		__CONSOLE__: JSON.stringify({ shared: consoleKnobs, routes: routeConsoles(), hover_readout: chart.hover_readout }),
		// Its own constant, so a false value removes the query popover from the bundle.
		__SHOW_PANEL_QUERY__: JSON.stringify(consoleKnobs.show_panel_query),
		__OPERATIONS_CHART__: JSON.stringify({ tick_density: chart.tick_density, readout_max_share: chart.readout_max_share }),
		__OPERATIONS_CORPUS__: JSON.stringify(operationsCorpusConfig()),
		__OPERATIONS_GARDENER__: JSON.stringify(operationsGardenerConfig()),
		__OPERATIONS_JUDGE_NAMES__: JSON.stringify(council.judge_names),
		// Whether readers see Thinkle yet; the console words a passed day by it.
		__THINKLE__: JSON.stringify({
			show_to_readers: thinkleSettings().show_to_readers,
			drawing: thinkleSettings().drawing,
			drawing_size: thinkleSettings().drawing_size,
			icon_crop: thinkleSettings().icon_crop,
			factor_labels: Object.fromEntries(thinkleSettings().factors.map(({ name, label }) => [name, label]))
		}),
		__EXPLORER_CONFIG__: JSON.stringify(explorerConfig()),
		__TRIAL_LEDGER_SOURCES__: JSON.stringify(trialLedgerSources()),
		__FRAME_CONFIG__: JSON.stringify(frameConfig()),
		// The icon line width in screen pixels. Icon.svelte converts it to Lucide's 24-unit grid.
		__ICON_STROKE_PX__: JSON.stringify(iconsConfig().stroke_px),
		// Configured slot counts for the generated reading-card palette tokens.
		__READER_PALETTE_COUNTS__: JSON.stringify(readerPaletteCounts()),
		// Feeds that share a publisher; only the stories blocks read it, so it lands in their chunk.
		__FEED_NEWSROOMS__: JSON.stringify(feedNewsrooms())
	}
});
