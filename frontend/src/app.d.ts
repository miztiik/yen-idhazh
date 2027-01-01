/// <reference types="@sveltejs/kit" />

declare global {
	/** The commit the site was built from, or null outside a git checkout. */
	const __APP_COMMIT__: string | null;

	/** `visuals.asset_base_url`. Empty means this site, and empty is what ships. */
	const __ASSET_BASE_URL__: string;

	/** What `uiConfig()` resolved at build time, injected by `vite.config.ts`.
	 *
	 * The root layout is a universal load, so it cannot open `config/` itself -
	 * see the note beside the definition. */
	const __UI_CONFIG__: import('$lib/server/config').ReaderUiConfig;

	/** The validated config for the dev-only browser speech page. */
	const __BROWSER_SPEECH__: import('@idhazh/common-contracts/config-files/browser-speech-config').BrowserSpeechConfig | null;

	/** What `assistConfig()` resolved at build time, injected by `vite.config.ts`.
	 *
	 * The reading routes search on the reader's own device and have no server
	 * load to read it - see the note beside the definition. */
	const __ASSIST_CONFIG__: import('$lib/server/config').AssistConfig;

	/** The encoder's failover leg, injected by `vite.config.ts` from `config/`.
	 *
	 * Our own origin is primary. Every field is empty or zero when the block is
	 * incomplete, and `baseUrl === ''` means there is no second origin at all. */
	const __ENCODER_SOURCE__: {
		baseUrl: string;
		cdnOrigins: string[];
		revision: string;
		digests: Record<string, string>;
		deadlineMs: number;
	};

	/** `ledger.engine_extension_repository`: where the query engine downloads its add-ons. */
	const __ENGINE_EXTENSION_REPOSITORY__: string;

	/** `ledger.archive_base_url`: the explorer's sole registry and compact source when nonempty. */
	const __ARCHIVE_BASE_URL__: string;

	/** `ledger.live_base_url`: optional public prefix for uncompacted live telemetry snapshots. */
	const __LIVE_BASE_URL__: string;

	/** `ledger.live_max_tail_days`: the maximum age of the recent packed bridge, in UTC days. */
	const __LIVE_MAX_TAIL_DAYS__: number;

	/** Shared knobs and each route's console file, injected by `vite.config.ts`. */
	const __CONSOLE__: import('$lib/server/config').ConsoleDefine;
	/** `console.show_panel_query`, on its own so a false value leaves the popover out of the build. */
	const __SHOW_PANEL_QUERY__: boolean;
	const __OPERATIONS_CHART__: Pick<import('$lib/server/config').ChartConfig, 'tick_density' | 'readout_max_share'>;
	const __OPERATIONS_CORPUS__: import('$lib/server/config').OperationsCorpusConfig;
	const __OPERATIONS_GARDENER__: import('$lib/server/config').OperationsGardenerConfig;
	const __OPERATIONS_JUDGE_NAMES__: readonly string[];
	const __THINKLE__: {
		readonly show_to_readers: boolean;
		readonly drawing: string;
		readonly drawing_size: readonly [number, number];
		readonly icon_crop: readonly [number, number, number];
		readonly factor_labels: Readonly<Record<string, string>>;
	};

	/** Data explorer route knobs, injected by `vite.config.ts`. */
	const __EXPLORER_CONFIG__: import('$lib/server/config').ExplorerConfig;
	const __TRIAL_LEDGER_SOURCES__: readonly import('$lib/console/explorer/registry').TrialLedgerSource[];

	/** Frame knobs, injected by `vite.config.ts`. */
	const __FRAME_CONFIG__: import('$lib/server/config').FrameConfig;

	/** `icons.stroke_px`: the icon line width in screen pixels. */
	const __ICON_STROKE_PX__: number;

	/** Configured reading-card palette slot counts, injected by `vite.config.ts`. */
	const __READER_PALETTE_COUNTS__: import('$lib/server/config').ReaderPaletteCounts;

	/** Feeds that share a publisher, injected by `vite.config.ts` from `config/sources.json`. */
	const __FEED_NEWSROOMS__: Readonly<Record<string, string>>;

	namespace App {}
}

export {};
