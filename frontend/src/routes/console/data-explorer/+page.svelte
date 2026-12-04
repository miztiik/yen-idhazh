
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { useWindowChoice } from '$lib/console/window-slot';
	import { questionSourceNotes } from '$lib/console/source-notes';
	import { createLedgerReader, explorerBaseUrl, type AskResult, type Column, type DateStamp, type FetchCost, type LedgerName, type LedgerReader, type Row, type SpanCost, type SpanGap } from '$lib/data/ledger';
	import Panel from '$lib/components/Panel.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import ChoiceTiles from '$lib/components/ChoiceTiles.svelte';
	import WindowControl from '$lib/components/WindowControl.svelte';
	import WindowControlSource from '$lib/components/WindowControlSource.svelte';
	import Notice from '$lib/components/Notice.svelte';
	import { explorerIdleSentence, explorerMissingSentence, explorerQuietSentence, explorerUnreachableSentence, refusedSentence } from '$lib/console/waiting';
	import { shortDate } from '$lib/format';
	import QuestionStrip from '$lib/console/explorer/QuestionStrip.svelte';
	import LedgerList from '$lib/console/explorer/LedgerList.svelte';
	import ColumnList from '$lib/console/explorer/ColumnList.svelte';
	import QueryEditor from '$lib/console/explorer/QueryEditor.svelte';
	import RunStatus from '$lib/console/explorer/RunStatus.svelte';
	import AnswerTable from '$lib/console/explorer/AnswerTable.svelte';
	import CopyAnswer from '$lib/console/explorer/CopyAnswer.svelte';
	import HistoryList from '$lib/console/explorer/HistoryList.svelte';
	import ShapePanel from '$lib/console/explorer/ShapePanel.svelte';
	import { chooseChart, countChartNotes, type ChosenRoles, type ExplorerChartType } from '$lib/console/explorer/shape';
	import { CHART_KINDS, MOST_ROLES, type RoleId } from '$lib/console/explorer/chart-roles';
	import { roleRowLines, roleSlotsPerLine } from '$lib/console/explorer/role-row';
	import { matchPresetSpan } from '$lib/console/explorer/preset-span';
	import { describeCutDays } from '$lib/console/explorer/days-read';
	import { gapLines } from '$lib/console/explorer/gaps';
	import { size, statusSentence } from '$lib/console/explorer/status';
	import { explorerAddress, parseExplorerAddress, LINK_TOO_LONG_NOTICE } from '$lib/console/explorer/address';
	import { keepRecentRun, keepSavedQuestion, forgetSavedQuestion, suggestedSaveName, type KeptQuestion, type RecentRun } from '$lib/console/explorer/keep';
	import { fetchRegistry, type LedgerRegistry } from '$lib/console/explorer/registry';
	import { consentedSelection, offersExample } from '$lib/data/ledger-catalog';
	import { parseLedgerCatalog } from '$lib/data/ledger-catalog';
	import type { LocalTable } from '$lib/data/local-tables';
	import type { ExplorerExample } from '$lib/server/config';
	import { isDay, type CutDays } from '$lib/data/slice-shapes';
	import { preflight } from '$lib/data/ask-reader';
	import Icon from '$lib/icons/Icon.svelte';
	import { formatNumber } from '$lib/number-format';

	let { data } = $props();

	const config = $derived(data.explorer);
	const presets = $derived(data.console.window_presets);
	const choice = useWindowChoice();
	// svelte-ignore state_referenced_locally
	let windowDays = $state(data.console.default_window_days);
	let fromDay = $state('');
	let toDay = $state('');
	let ready = $state(false);
	let registry = $state<LedgerRegistry | null>(null);
	let reader: LedgerReader | null = null;
	let session = 0;
	let pricing = 0;
	let describing = 0;
	let registryError = $state<string | null>(null);
	let filter = $state('');
	let selected = $state<LedgerName[]>([]);
	let browsed = $state('');
	let imports = $state<LocalTable[]>([]);
	let importing = $state(false);
	let answerUsesLocal = $state(false);
	let answeredSql = $state('');
	let sql = $state('SELECT count(*) AS rows FROM "published"');
	let costing = $state(false);
	let initializing = $state(true);
	let running = $state(false);
	let refreshing = $state(false);
	let cost = $state<SpanCost>({ files: 0, bytes: 0, readFrom: null, readTo: null, cut: [], through: {} });
	let lastMs = $state<number | null>(null);
	let lastRead = $state<FetchCost | null>(null);
	let result = $state<AskResult | null>(null);
	// The notes the last answer can give, which the chart's foot keeps room for while a run is busy
	// and after one that brought no answer, so a Run moves the drawing's bottom edge only when an
	// answer that can give another number of notes arrives. Before the first answer there are none.
	let chartNoteCount = $state(0);
	let orderedRows = $state<Row[]>([]);
	let ledgerColumns = $state<Column[]>([]);
	let runSpan = $state<{ from: DateStamp; to: DateStamp } | null>(null);
	let wide = $state(false);
	let ledgersOpen = $state(false);
	let columnsOpen = $state(false);
	let readoutBand = $state(0);
	let savedQuestions = $state<KeptQuestion[]>([]);
	let recentRuns = $state<RecentRun[]>([]);
	let keepNotice = $state<string | null>(null);
	let linkNotices = $state<string[]>([]);
	let copyNotice = $state('');
	let storageWorks = $state(true);
	let storageNoticeDismissed = $state(false);
	// The reader's chart and columns, kept for as long as the page is open and never saved or linked.
	// Until the reader presses a tile or picks a column, each answer opens on the chart its columns choose.
	let chosenType = $state<ExplorerChartType | null>(null);
	let chosenRoles = $state<ChosenRoles>({});
	let shapeTiles = $state<HTMLElement | null>(null);
	let activeResultTab = $state<'table' | 'chart'>('table');
	let saving = $state(false);
	let draftName = $state('');
	let nameField = $state<HTMLInputElement | null>(null);
	let saveButton = $state<HTMLButtonElement | null>(null);
	let answerOffscreen = $state(false);

	const ledgers = $derived((registry?.entries ?? []).filter((ledger) => ledger.publish_to_data_explorer));
	const enabled = $derived(ledgers.map((ledger) => ledger.name));
	const examples = $derived.by(() => {
		const catalog = registry;
		return catalog === null ? [] : config.examples.filter((example) => offersExample(catalog, example));
	});
	const emptyCatalog = parseLedgerCatalog({ families: [] });
	const columnLabel = $derived('Table columns');
	const answerRows = $derived(result !== null && result.state === 'ok' ? (result.rows as Row[]) : []);
	const answerColumns = $derived(result !== null && result.state === 'ok' ? result.columns : []);
	const noticeText = $derived([keepNotice, copyNotice, !storageWorks && !storageNoticeDismissed ? 'This browser keeps nothing.' : ''].filter(Boolean).join(' '));
	const persistentNotice = $derived(!storageWorks && !storageNoticeDismissed);
	const readoutLines = $derived(config.readout_lines[readoutBand] ?? config.readout_lines[0]);
	const chartNoteLines = $derived(config.chart_note_lines[readoutBand] ?? config.chart_note_lines[0]);
	const roleSlots = $derived(roleSlotsPerLine(MOST_ROLES, config.role_slots_per_line)[readoutBand] ?? MOST_ROLES);
	const roleLines = $derived(roleRowLines(MOST_ROLES, config.role_slots_per_line)[readoutBand] ?? 1);
	const presetSpan = $derived(matchPresetSpan(fromDay, toDay, todayUtc(), presets));
	const editorLines = $derived(config.editor_lines_shown[wide ? 1 : 0]);
	const statusText = $derived(statusLine());
	const statusTone = $derived(result?.state === 'unreachable' ? 'warn' : 'neutral');
	const answered = $derived(result?.state === 'ok' || result?.state === 'quiet' ? result : null);
	const sourceNotes = $derived(
		running ? [] : answered !== null ? questionSourceNotes(answered.coverage, answered.liveGeneratedAt)
			: result === null && !costing ? questionSourceNotes(cost.coverage, cost.liveGeneratedAt) : []
	);
	const sourceStatus = $derived.by(() => {
		if (running) return 'Waiting for the current answer.';
		if (answered !== null) {
			const repository = sourceNotes.length > 0 ? 'Repository coverage for the last answer.' : 'No repository dates were covered by the last answer.';
			return answerUsesLocal ? `${repository} Ledger dates do not filter local rows.` : repository;
		}
		if (result !== null) return 'The last question did not return repository coverage.';
		if (sourceNotes.length > 0) return 'Planned repository coverage (not read).';
		return 'No repository dates have been read.';
	});
	const registryRefresh = $derived(ready ? {
		label: refreshing ? 'Refreshing registry...' : 'Refresh registry',
		busy: refreshing,
		blocked: initializing || importing || running,
		warning: imports.length > 0 ? 'Refresh clears imported tables.' : undefined,
		run: () => void refreshRegistry(true)
	} : undefined);
	// Repository availability does not prevent a local-only question.
	const canRun = $derived(!initializing && !refreshing && !importing && !running && sql.trim() !== '');
	const answerLink = $derived(result !== null && !running && answerOffscreen ? '#data-explorer-rows' : '');
	const shapeBounds = $derived({
		chartMinRows: config.chart_min_rows,
		rankMax: config.rank_max,
		fleetMinRows: data.console.fleet_min_rows,
		bandwidthMinKinds: data.console.bandwidth_min_kinds,
		seriesFloorShare: config.series_floor_share
	});
	// The chart reads the answer's rows already in memory, so a choice redraws and fetches nothing.
	const drawnAnswer = $derived(!running && result !== null && result.state === 'ok' ? result : null);
	const chart = $derived(chooseChart(drawnAnswer?.columns ?? [], (drawnAnswer?.rows ?? []) as Row[], shapeBounds, chosenType, chosenRoles));

	function chooseType(type: ExplorerChartType) {
		chosenType = type;
		// Keep the checked tile whole in view where the tiles are wider than their line, by moving
		// the group's own scroll and never the page's.
		void tick().then(() => {
			const tile = shapeTiles?.querySelector<HTMLElement>(`[data-shape-choice="${type}"]`);
			if (shapeTiles === null || tile === null || tile === undefined) return;
			const group = shapeTiles.getBoundingClientRect();
			const box = tile.getBoundingClientRect();
			if (box.left < group.left) shapeTiles.scrollLeft -= group.left - box.left;
			else if (box.right > group.right) shapeTiles.scrollLeft += box.right - group.right;
		});
	}

	function chooseRole(type: ExplorerChartType, role: RoleId, values: string[]) {
		chosenType = type;
		chosenRoles = { ...chosenRoles, [type]: { ...chosenRoles[type], [role]: values } };
	}

	const SAVED_KEY = 'yen-idhazh:data-explorer:saved';
	const HISTORY_KEY = 'yen-idhazh:data-explorer:history';

	function todayUtc(): DateStamp {
		const now = new Date(Date.now());
		return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
	}
	function addDays(day: DateStamp, delta: number): DateStamp {
		const d = new Date(`${day}T00:00:00Z`);
		d.setUTCDate(d.getUTCDate() + delta);
		return d.toISOString().slice(0, 10);
	}
	function minReachDay(): DateStamp {
		return addDays(todayUtc(), 1 - config.reach_days);
	}
	function setSpan(from: DateStamp, to: DateStamp) {
		const min = minReachDay();
		const max = todayUtc();
		const clampedTo = to > max ? max : to < min ? min : to;
		const clampedFrom = from < min ? min : from > clampedTo ? clampedTo : from;
		fromDay = clampedFrom;
		toDay = clampedTo;
		windowDays = spanDays();
		void updateCost();
	}
	function changeFrom(input: HTMLInputElement) {
		const next = input.value > toDay ? toDay : input.value;
		input.value = next;
		setSpan(next, toDay);
	}
	function changeTo(input: HTMLInputElement) {
		const next = input.value < fromDay ? fromDay : input.value;
		input.value = next;
		setSpan(fromDay, next);
	}
	function spanDays(): number {
		if (!fromDay || !toDay) return windowDays;
		return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / 86_400_000) + 1;
	}
	function span(): { from: DateStamp; to: DateStamp } {
		return { from: fromDay, to: toDay };
	}

	function emptyLedgerLines(): string {
		const lines = (cost.ledgers ?? [])
			.map((ledger) => ({ ledger, through: cost.through[ledger] }))
			.filter((entry): entry is { ledger: LedgerName; through: string } => entry.through !== undefined && fromDay !== '' && entry.through < fromDay)
			.map((entry) => `Nothing in ${entry.ledger} after ${shortDate(entry.through)}.`);
		return lines.join(' ');
	}

	function statusLine(): string {
		const currentAnswer = sql === answeredSql;
		if (running) return 'Preparing the SQL tables and running the question.';
		if (refreshing && registry === null && registryError === null) return 'Loading the table registry.';
		if (keepNotice !== null) return statusSentence({ state: 'notice', notice: keepNotice }, data.number_format);
		if (linkNotices.length > 0) return statusSentence({ state: 'link', linkNotices }, data.number_format);
		if (importing) return 'Inspecting the local Parquet file. Nothing is uploaded.';
		if (costing) return statusSentence({ state: 'costing' }, data.number_format);
		if (currentAnswer && result?.state === 'ok' && lastRead !== null) {
			return statusSentence({ state: 'answered', ms: lastMs, read: lastRead }, data.number_format);
		}
		if (currentAnswer && result?.state === 'quiet' && lastRead !== null) {
			return statusSentence({ state: 'quiet', ms: lastMs, read: lastRead }, data.number_format);
		}
		if (currentAnswer && result?.state === 'refused') return statusSentence({ state: 'refused' }, data.number_format);
		if (currentAnswer && result?.state === 'missing') return statusSentence({ state: 'missing', ledger: result.ledger }, data.number_format);
		if (currentAnswer && result?.state === 'unreachable') return statusSentence({ state: result.fault === 'engine' ? 'unreachable-engine' : 'unreachable-files' }, data.number_format);
		if (cost.failure?.state === 'missing') return explorerMissingSentence(cost.failure.ledger);
		if (cost.failure?.state === 'refused') return refusedSentence(cost.failure.because, data.number_format);
		if (cost.failure?.state === 'unreachable') return explorerUnreachableSentence(cost.failure.ledger, cost.failure.at, cost.failure.fault);
		const refusal = preflight(cost, config.max_files, config.max_fetch_bytes);
		if (refusal !== null) return refusedSentence(refusal, data.number_format);
		const locals = imports.filter((table) => cost.locals?.includes(table.alias));
		const localBytes = locals.reduce((sum, table) => sum + table.bytes, 0);
		if ((cost.ledgers?.length ?? 0) === 0) {
			return locals.length > 0
				? `Run will read ${formatNumber(locals.length, data.number_format, { exact: true })} local ${locals.length === 1 ? 'table' : 'tables'}, ${size(localBytes, data.number_format)}. Ledger dates do not filter local rows.`
				: 'Run will evaluate this question without reading tables.';
		}
		const empty = emptyLedgerLines();
		return `${statusSentence({ state: 'idle', files: cost.files - locals.length, bytes: cost.bytes - localBytes, ledgers: cost.ledgers?.length ?? 0 }, data.number_format)}${locals.length ? ` Also reads ${formatNumber(locals.length, data.number_format, { exact: true })} local ${locals.length === 1 ? 'table' : 'tables'}, ${size(localBytes, data.number_format)}, without date filtering.` : ''}${empty ? ` ${empty}` : ''}`;
	}
	function explorerGapLines(gaps: readonly SpanGap[]) {
		const catalog = registry;
		return catalog === null ? [] : gapLines(catalog, gaps);
	}
	function siteFromText(): string {
		const span = runSpan;
		if (result === null || (result.state !== 'ok' && result.state !== 'quiet') || span === null) return '';
		return result.cut.map((one) => describeCutDays(one, span.to)).join(' ');
	}
	function selectResultTab(tab: 'table' | 'chart') {
		activeResultTab = tab;
	}
	function resultTabKey(event: KeyboardEvent) {
		// Only a tab's own arrows move between the tabs: the open tab's controls stand in the same
		// strip, and the chart tiles take Left and Right to choose a chart.
		if ((event.target as HTMLElement | null)?.getAttribute('role') !== 'tab') return;
		if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
			event.preventDefault();
			activeResultTab = activeResultTab === 'table' ? 'chart' : 'table';
			void tick().then(() => document.getElementById(`explorer-tab-${activeResultTab}`)?.focus());
		}
	}
	function selectConsented(names: readonly string[]) {
		if (registry === null) return;
		const selection = consentedSelection(registry, names);
		selected = selection.names;
		browsed = selection.names[0] ?? '';
		void describeColumns();
		if (selection.notice) keepNotice = selection.notice;
	}
	function browse(name: string) {
		browsed = name;
		void describeColumns();
	}
	async function importFile(file: File) {
		const currentReader = reader;
		if (currentReader === null || importing) return;
		const readingSession = session;
		importing = true;
		try {
			const table = await currentReader.question.importFile(file, config.max_fetch_bytes, config.max_files);
			if (readingSession !== session) return;
			imports = currentReader.question.localTables();
			browse(table.alias);
			void updateCost();
			copyNotice = `Imported as "${table.alias}". Use this table name in SQL. The file stays on this page.`;
		} catch (error) {
			console.warn('Data explorer local import:', error);
			if (readingSession === session) keepNotice = `Import failed: ${error instanceof Error ? error.message : String(error)}`;
		} finally { if (readingSession === session) importing = false; }
	}
	async function removeFile(alias: string) {
		const currentReader = reader;
		if (currentReader === null || importing || running) return;
		const readingSession = session;
		importing = true;
		try {
			await currentReader.question.removeFile(alias);
			if (readingSession !== session) return;
			imports = currentReader.question.localTables();
			if (browsed === alias) browsed = '';
			void describeColumns();
			result = null;
			lastRead = null;
			void updateCost();
		} catch (error) {
			console.warn('Data explorer local removal:', error);
			if (readingSession === session) keepNotice = `Remove failed: ${String(error)}`;
		} finally { if (readingSession === session) importing = false; }
	}
	function pick(example: ExplorerExample) {
		selectConsented(example.ledgers);
		const days = presets.includes(example.days) ? example.days : windowDays;
		setWindow(days);
		sql = example.sql;
		void updateCost();
	}
	function pickSaved(question: KeptQuestion) {
		selectConsented(question.ledgers);
		if (question.from !== undefined && question.end !== undefined) setSpan(question.from, question.end);
		else setWindow(presets.includes(question.days) ? question.days : windowDays);
		sql = question.statement;
		void updateCost();
	}
	function pickRun(run: RecentRun) {
		selectConsented(run.ledgers);
		if (run.from !== undefined && run.end !== undefined) setSpan(run.from, run.end);
		else setWindow(presets.includes(run.days) ? run.days : windowDays);
		sql = run.statement;
		void updateCost();
	}
	function setWindow(days: number) {
		choice.select(days);
		windowDays = days;
		toDay = todayUtc();
		fromDay = addDays(toDay, 1 - days);
		void updateCost();
	}
	/** Read the ledger registry, and on Refresh drop every index this page has read first. */
	async function refreshRegistry(afresh = false, update = true) {
		if (afresh && (initializing || refreshing || importing || running)) return;
		if (afresh && imports.length > 0) keepNotice = 'Refresh removed local tables. Import their files again before running SQL that names them.';
		const refreshingSession = ++session;
		++pricing;
		refreshing = true;
		registryError = null;
		const oldReader = reader;
		reader = null;
		registry = null;
		imports = [];
		importing = false;
		result = null;
		answerUsesLocal = false;
		runSpan = null;
		chartNoteCount = 0;
		lastRead = null;
		ledgerColumns = [];
		running = false;
		costing = false;
		cost = { files: 0, bytes: 0, readFrom: null, readTo: null, cut: [], through: {} };
		try {
			if (afresh) await oldReader?.startAfresh();
			if (refreshingSession !== session) return;
			const prefix = explorerBaseUrl();
			const catalog = await fetchRegistry(fetch, prefix);
			if (refreshingSession !== session) return;
			registry = catalog;
			reader = createLedgerReader(catalog, prefix);
			selectConsented(selected);
			if (update) await updateCost();
		} catch (error) {
			if (refreshingSession !== session) return;
			registryError = error instanceof Error ? error.message : String(error);
			registry = null;
			reader = createLedgerReader(emptyCatalog, explorerBaseUrl());
			ledgerColumns = [];
			if (update) await updateCost();
		} finally {
			if (refreshingSession === session) refreshing = false;
		}
	}

	function parseLedgerList(value: unknown): LedgerName[] | null {
		if (!Array.isArray(value)) return null;
		const names: LedgerName[] = [];
		for (const item of value) {
			if (typeof item !== 'string') return null;
			names.push(item);
		}
		return names;
	}

	function validStatement(value: unknown): string | null {
		return typeof value === 'string' && value.length <= config.query_max_chars ? value : null;
	}

	function validDays(value: unknown): number | null {
		return typeof value === 'number' && Number.isInteger(value) && presets.includes(value) ? value : null;
	}

	function validStoredDay(value: unknown): DateStamp | null {
		if (!isDay(value)) return null;
		const min = minReachDay();
		const max = todayUtc();
		return value >= min && value <= max ? value : null;
	}

	function validName(value: unknown): string | null {
		return typeof value === 'string' && value.length > 0 && value.length <= config.save_name_max_chars ? value : null;
	}

	function validStoredSaved(value: unknown): KeptQuestion | null {
		if (value === null || typeof value !== 'object') return null;
		const raw = value as Record<string, unknown>;
		const ledgers = parseLedgerList(raw.ledgers);
		const days = validDays(raw.days);
		const statement = validStatement(raw.statement);
		const name = validName(raw.name);
		if (ledgers === null || days === null || statement === null || name === null || typeof raw.id !== 'string' || typeof raw.updatedAt !== 'string') return null;
		const from = validStoredDay(raw.from);
		const end = validStoredDay(raw.end);
		if ((raw.from !== undefined || raw.end !== undefined) && (from === null || end === null || from > end)) return null;
		return { id: raw.id, name, statement, ledgers, days, ...(from !== null && end !== null ? { from, end } : {}), updatedAt: raw.updatedAt };
	}

	function validStoredRun(value: unknown): RecentRun | null {
		if (value === null || typeof value !== 'object') return null;
		const raw = value as Record<string, unknown>;
		const ledgers = parseLedgerList(raw.ledgers);
		const days = validDays(raw.days);
		const statement = validStatement(raw.statement);
		if (ledgers === null || days === null || statement === null || typeof raw.id !== 'string' || typeof raw.askedAt !== 'string' || typeof raw.rows !== 'number' || typeof raw.ms !== 'number') return null;
		const from = validStoredDay(raw.from);
		const end = validStoredDay(raw.end);
		if ((raw.from !== undefined || raw.end !== undefined) && (from === null || end === null || from > end)) return null;
		return { id: raw.id, statement, ledgers, days, ...(from !== null && end !== null ? { from, end } : {}), rows: raw.rows, ms: raw.ms, askedAt: raw.askedAt };
	}

	function readStored<T>(key: string, keep: (value: unknown) => T | null): T[] {
		try {
			const raw = localStorage.getItem(key);
			if (raw === null) return [];
			const parsed = JSON.parse(raw);
			if (!Array.isArray(parsed)) {
				console.info(`Data explorer storage ${key} was not a list and was dropped.`);
				return [];
			}
			const kept: T[] = [];
			for (const entry of parsed) {
				const item = keep(entry);
				if (item === null) console.info(`Data explorer storage ${key} entry was invalid and was dropped.`);
				else kept.push(item);
			}
			return kept;
		} catch {
			storageWorks = false;
			storageNoticeDismissed = false;
			return [];
		}
	}

	function writeStored<T>(key: string, value: readonly T[]) {
		try {
			localStorage.setItem(key, JSON.stringify(value));
			storageWorks = true;
			storageNoticeDismissed = false;
		} catch {
			storageWorks = false;
			storageNoticeDismissed = false;
		}
	}

	async function replaceAddress(): Promise<boolean> {
		const address = await explorerAddress({
			basePath: location.pathname,
			ledgers: selected,
			days: windowDays,
			statement: sql,
			maxBytes: config.link_max_bytes,
			...(presetSpan === null ? { from: fromDay, end: toDay } : {})
		});
		history.replaceState(history.state, '', `${address.href}${location.hash}`);
		linkNotices = [...address.notices];
		return address.linkedStatement;
	}

	async function copyLink() {
		await replaceAddress();
		try {
			await navigator.clipboard.writeText(location.href);
			copyNotice = 'Copied the link. Opening it fills the editor and runs nothing.';
		} catch {
			copyNotice = 'This browser did not let the page write to the clipboard.';
		}
	}

	async function copyQuestion() {
		try {
			await navigator.clipboard.writeText(sql);
			copyNotice = 'Copied the question.';
		} catch {
			copyNotice = 'This browser did not let the page write to the clipboard.';
		}
	}

	function saveQuestion(name: string) {
		const next: KeptQuestion = {
			id: `${name.trim().toLowerCase()}:${sql}`,
			name: name.trim(),
			statement: sql,
			ledgers: selected,
			days: windowDays,
			...(presetSpan === null ? { from: fromDay, end: toDay } : {}),
			updatedAt: new Date(Date.now()).toISOString()
		};
		const kept = keepSavedQuestion(savedQuestions, next, config.saved_max);
		savedQuestions = [...kept.items];
		keepNotice = kept.notice ?? `Saved "${next.name}".`;
		writeStored(SAVED_KEY, savedQuestions);
		void replaceAddress();
	}

	// Save hands focus to the name field with the suggestion selected, so typing replaces it;
	// Keep and Cancel hand it back to Save, so it never falls to the page.
	async function startSaving() {
		draftName = suggestedSaveName(sql, config.save_name_max_chars);
		saving = true;
		await tick();
		nameField?.focus();
		nameField?.select();
	}

	async function stopSaving() {
		saving = false;
		await tick();
		saveButton?.focus();
	}

	function keepDraft() {
		if (!draftName.trim()) return;
		saveQuestion(draftName);
		void stopSaving();
	}

	function forget(question: KeptQuestion) {
		savedQuestions = [...forgetSavedQuestion(savedQuestions, question.id)];
		writeStored(SAVED_KEY, savedQuestions);
	}

	async function updateCost() {
		if (!ready) return;
		const price = ++pricing;
		const readingSession = session;
		const currentReader = reader;
		if (currentReader === null) return;
		costing = true;
		try {
			const nextCost = await currentReader.question.cost(questionOptions(sql));
			if (price !== pricing || readingSession !== session) return;
			cost = nextCost;
		} finally {
			if (price === pricing && readingSession === session) costing = false;
		}
	}
	async function describeColumns() {
		const version = ++describing;
		const readingSession = session;
		const currentReader = reader;
		const table = browsed;
		ledgerColumns = [];
		if (currentReader === null) return;
		const local = imports.find((one) => one.alias === table);
		const columns = local !== undefined ? [...local.columns] : registry?.get(table)?.publish_to_data_explorer
			? await currentReader.askColumns([table], fromDay, toDay, config.max_fetch_bytes, config.max_files) : [];
		if (readingSession === session && version === describing) ledgerColumns = columns;
	}
	function questionOptions(statement: string) {
		const allowUnpackedServing = config.examples.some((example) =>
			example.id === 'throughput-by-machine' && example.sql.trim() === statement.trim());
		return { ledgers: [], from: fromDay, to: toDay, sql: statement, maxChars: config.query_max_chars, maxRows: config.max_rows, maxFetchBytes: config.max_fetch_bytes, maxFiles: config.max_files, allowUnpackedServing };
	}

	async function run() {
		const currentReader = reader;
		if (!canRun || currentReader === null) return;
		running = true;
		const readingSession = session;
		// What this run asks, read once as it starts: the question, the ledgers and the span may change
		// while the answer is on its way, and the answer, the link and History all belong to what was asked.
		const asked = { statement: sql, ledgers: [...selected], days: windowDays, span: span(), custom: presetSpan === null };
		await replaceAddress();
		if (readingSession !== session) return;
		lastRead = null;
		const started = performance.now();
		try {
			const answer = await currentReader.question.ask({ ...questionOptions(asked.statement), from: asked.span.from, to: asked.span.to });
			if (readingSession !== session) return;
			lastMs = Math.round(performance.now() - started);
			// The window goes with its answer, so the lines under the answer change only on a run.
			runSpan = asked.span;
			result = answer;
			answeredSql = asked.statement;
			answerUsesLocal = currentReader.question.lastScope().locals.length > 0;
			if (answer.state === 'ok') chartNoteCount = countChartNotes(answer.columns, answer.rows as Row[], shapeBounds, answer.capped);
			else if (answer.state === 'quiet') chartNoteCount = 0;
			if ((answer.state === 'ok' || answer.state === 'quiet') && 'read' in answer) {
				lastMs = answer.read.ms;
				lastRead = answer.read;
			}
			const rows = answer.state === 'ok' ? answer.rows.length : 0;
			const nextRun: RecentRun = {
				id: new Date(Date.now()).toISOString(),
				statement: asked.statement,
				ledgers: asked.ledgers,
				days: asked.days,
				...(asked.custom ? { from: asked.span.from, end: asked.span.to } : {}),
				rows,
				ms: lastMs ?? Math.round(performance.now() - started),
				askedAt: new Date(Date.now()).toISOString()
			};
			recentRuns = [...keepRecentRun(recentRuns, nextRun, config.history_max)];
			writeStored(HISTORY_KEY, recentRuns);
		} finally {
			if (readingSession === session) running = false;
		}
	}

	onMount(() => {
		ready = true;
		windowDays = choice.days;
		toDay = todayUtc();
		fromDay = addDays(toDay, 1 - windowDays);
		const query = matchMedia(`(min-width: ${data.frame.breakpoints_px[1]}px)`);
		let previousWide = query.matches;
		const sync = () => {
			wide = query.matches;
			if (wide !== previousWide) {
				ledgersOpen = wide;
				columnsOpen = wide;
				previousWide = wide;
			}
			const width = window.innerWidth;
			readoutBand = width < data.frame.breakpoints_px[0] ? 0 : width < data.frame.breakpoints_px[1] ? 1 : width < data.frame.breakpoints_px[2] ? 2 : 3;
		};
		sync();
		ledgersOpen = wide;
		columnsOpen = wide;
		query.addEventListener('change', sync);
		addEventListener('resize', sync);
		const answerRegion = document.querySelector('[data-workbench-region="answer"]');
		const answerObserver = answerRegion === null ? null : new IntersectionObserver(([entry]) => {
			answerOffscreen = !entry.isIntersecting && entry.boundingClientRect.top > 0;
		});
		if (answerRegion !== null) answerObserver?.observe(answerRegion);
		void (async () => {
			await refreshRegistry(false, false);
			if (!ready) return;
			savedQuestions = readStored<KeptQuestion>(SAVED_KEY, validStoredSaved);
			recentRuns = readStored<RecentRun>(HISTORY_KEY, validStoredRun);
			if (location.search) {
				const catalog = registry;
				const parsed = await parseExplorerAddress(location.search, {
					ledgerNames: catalog?.entries.map((entry) => entry.name) ?? [],
					windowPresets: presets, defaultDays: choice.days, today: todayUtc(), reachDays: config.reach_days
				});
				if (parsed.ledgers.length > 0) selectConsented(parsed.ledgers);
				if (parsed.from !== null && parsed.end !== null) setSpan(parsed.from, parsed.end);
				else setWindow(parsed.days);
				sql = parsed.statement;
				linkNotices = [...parsed.notices, ...(parsed.statement ? ['This question came from a link. Read it before you press Run.'] : [])];
			} else if (recentRuns[0] !== undefined) {
				selectConsented(recentRuns[0].ledgers);
				sql = recentRuns[0].statement;
			} else {
				const first = examples[0];
				if (first !== undefined) {
					selectConsented(first.ledgers);
					setWindow(choice.days);
					sql = first.sql;
				}
			}
			await updateCost();
			initializing = false;
		})();
		return () => {
			ready = false;
			++session;
			++pricing;
			const previousReader = reader;
			reader = null;
			void previousReader?.startAfresh().catch((error) => console.warn('Data explorer cleanup:', error));
			query.removeEventListener('change', sync);
			removeEventListener('resize', sync);
			answerObserver?.disconnect();
		};
	});
</script>

<svelte:head>
	<title>Data explorer &mdash; Console &mdash; {data.ui.site_title}</title>
</svelte:head>

<WindowControlSource route="data-explorer" days={windowDays} {presets} {ready} busy={refreshing}
	{sourceNotes} {sourceStatus} sourceError={registryError === null ? undefined : 'The registry did not load. Use Refresh registry to try again.'}
	refresh={registryRefresh} onChange={setWindow} />
<Notice text={noticeText} durationMs={config.notice_ms} persistent={persistentNotice} onClose={() => { copyNotice = ''; keepNotice = null; if (!storageWorks) storageNoticeDismissed = true; }} />

<div class="workbench" style={`--idle-height:${data.console.chart_height}px;--editor-lines:${editorLines};--role-slots:${roleSlots};--role-lines:${roleLines};--note-lines:${chartNoteLines}`}>
<Panel id="data-explorer-ask" title="Your question">
	<div class="question-panel">
		<div data-workbench-region="questions">
			<QuestionStrip {examples} published={enabled} saved={savedQuestions} shown={config.strip_shown} onPick={pick} onPickSaved={pickSaved} onForget={forget} />
			<div class="question-links">
				<HistoryList runs={recentRuns} onPick={pickRun} />
				<a class="how-to" href={`${data.docsBase}/blob/main/docs/how-to/query-a-ledger-from-the-console.md`}><Icon id="docs" /> Read the Data explorer how-to</a>
			</div>
		</div>
		<div class="question-grid" class:wide>
			<details data-workbench-region="ledgers" class="rail-region" bind:open={ledgersOpen}>
				<summary>Tables: {ledgers.length + imports.length}</summary>
				<LedgerList ledgers={ledgers} {browsed} {imports} {filter} onBrowse={browse} onFilter={(value) => (filter = value)} onImport={importFile} onRemove={removeFile} busy={importing || running} {refreshing} />
			</details>
			<div class="editor-stack">
				{#if registryError}<p class="state warn">{registryError} Local files and questions without repository tables still work. Refresh to retry the registry.</p>{/if}
				<div data-workbench-region="editor">
					<div class="editor-head">
						<label for="explorer-sql"><Icon id="query-editor" /> DuckDB SQL</label>
						<WindowControl
							days={presetSpan}
							presets={presets}
							busy={costing || running}
							ready={ready}
							statusId={null}
							onChange={setWindow}
						/>
						<div class="date-fields">
							<span class="date-scope">Ledger dates only</span>
							<label>From (UTC)<input type="date" value={fromDay} min={minReachDay()} max={toDay < todayUtc() ? toDay : todayUtc()} oninput={(event) => changeFrom(event.currentTarget)} onchange={(event) => changeFrom(event.currentTarget)} /></label>
							<label>To (UTC)<input type="date" value={toDay} min={fromDay > minReachDay() ? fromDay : minReachDay()} max={todayUtc()} oninput={(event) => changeTo(event.currentTarget)} onchange={(event) => changeTo(event.currentTarget)} /></label>
						</div>
						<div class="editor-actions" data-explorer-actions>
							{#if saving}
								<label>Name <input bind:this={nameField} bind:value={draftName} maxlength={config.save_name_max_chars} /></label>
								<button type="button" onclick={keepDraft} disabled={!draftName.trim()}><Icon id="saved" /> Keep</button>
								<button type="button" onclick={stopSaving}>Cancel</button>
							{:else}
								<button type="button" bind:this={saveButton} onclick={startSaving} disabled={!storageWorks || sql.trim() === ''}><Icon id="saved" /> Save</button>
								<button type="button" onclick={copyLink}><Icon id="share-link" /> Copy link</button>
								{#if linkNotices.includes(LINK_TOO_LONG_NOTICE)}<button type="button" class="copy-question" onclick={copyQuestion}><Icon id="copy" /> Copy question</button>{/if}
							{/if}
							<!-- Last, so nothing that changes to its left moves it. -->
							<button type="button" class="run-button" aria-label={running ? 'Running' : 'Run'} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={initializing} aria-disabled={!canRun} aria-busy={running} onclick={() => void run()}>
								<Icon id="query-run" />
								<span class="run-words"><span class:hidden-word={running}>Run</span><span class:hidden-word={!running}>Running</span></span>
								<span class="run-shortcut">Ctrl+Enter</span>
							</button>
						</div>
					</div>
					<QueryEditor value={sql} maxChars={config.query_max_chars} lines={editorLines} onInput={(value) => { sql = value; if (linkNotices.some((notice) => notice.includes('came from a link'))) linkNotices = []; void updateCost(); }} onRun={run} />
				</div>
				<RunStatus text={statusText} lines={readoutLines} tone={statusTone} href={answerLink}
					files={lastRead?.files ?? cost.files} bytes={lastRead?.bytes ?? cost.bytes} />
			</div>
			<details data-workbench-region="columns" class="rail-region" bind:open={columnsOpen}>
				<summary>{columnLabel} ({ledgerColumns.length})</summary>
				<ColumnList columns={ledgerColumns} label={columnLabel} catalog={imports.some((table) => table.alias === browsed) ? emptyCatalog : registry ?? emptyCatalog} table={browsed} onMessage={(message) => copyNotice = message} />
			</details>
		</div>
	</div>
</Panel>

{#snippet shapeActions()}
	<!-- Every chart, on every answer, in one order, and every tile can be pressed: one these columns
	     cannot draw says what it needs inside the drawing. -->
	<fieldset class="shape-actions" bind:this={shapeTiles}>
		<legend class="sr-only">Draw it as</legend>
		<ChoiceTiles
			name="explorer-shape"
			items={CHART_KINDS.map((kind) => ({ value: kind.type, shown: kind.option, spoken: kind.option, icon: kind.icon }))}
			selected={chart.type}
			tileAttribute="data-shape-choice"
			onChange={chooseType}
		/>
	</fieldset>
{/snippet}

{#snippet gapNotes(gaps: readonly SpanGap[])}
	{#each explorerGapLines(gaps) as line (`${line.ledger} ${line.kind}`)}
		<p class="gap-note" data-explorer-gap={line.kind} data-ledger={line.ledger}>{line.text}</p>
	{/each}
{/snippet}

<!-- Where an answer starts when its window began earlier: grey for each ledger whose earlier days
     are not on this site, amber for days the repository could not give it. -->
{#snippet startNotes(cut: readonly CutDays[], lastDay: DateStamp)}
	{#each cut as one (one.ledger)}{' '}{describeCutDays(one, lastDay)}{/each}
{/snippet}

<div class="result-region" data-workbench-region="answer">
	<div class="result-tabs" role="tablist" aria-label="Answer view" tabindex="-1" onkeydown={resultTabKey}>
		<button id="explorer-tab-table" type="button" role="tab" aria-selected={activeResultTab === 'table'} aria-controls="data-explorer-rows" tabindex={activeResultTab === 'table' ? 0 : -1} onclick={() => selectResultTab('table')}>Table</button>
		<button id="explorer-tab-chart" type="button" role="tab" aria-selected={activeResultTab === 'chart'} aria-controls="data-explorer-shape" tabindex={activeResultTab === 'chart' ? 0 : -1} onclick={() => selectResultTab('chart')}>Chart</button>
		<div class="result-actions">
			{#if activeResultTab === 'table' && result !== null && result.state === 'ok'}
				<CopyAnswer columns={answerColumns} rows={orderedRows.length > 0 ? orderedRows : answerRows} onMessage={(text) => (copyNotice = text)} />
			{:else if activeResultTab === 'chart'}
				{@render shapeActions()}
			{/if}
		</div>
	</div>
	<div id="data-explorer-rows" data-console-panel-id="data-explorer-rows" role="tabpanel" aria-labelledby="explorer-tab-table" hidden={activeResultTab !== 'table'}>
		<h2 class="sr-only">The answer</h2>
		{#key running ? 'loading' : result?.state ?? 'idle'}
			{#if running}
				<div class="answer-state" data-state="loading" aria-busy="true">Running the question...</div>
			{:else if result === null}
				<div class="answer-state" data-explorer-idle>{explorerIdleSentence()}</div>
			{:else if result.state === 'ok'}
				<AnswerTable columns={result.columns} rows={result.rows as Row[]} capped={result.capped} maxRows={config.max_rows} pageSize={config.row_page} cellMaxCh={config.cell_max_ch} barSpreadShare={config.bar_spread_share} siteFromText={siteFromText()} gapLines={explorerGapLines(result.gaps)} onOrderChange={(rows) => (orderedRows = rows)} />
			{:else if result.state === 'quiet'}
				<div class="answer-state" data-state="quiet">{explorerQuietSentence()}{#if runSpan}{@render startNotes(result.cut, runSpan.to)}{/if}{@render gapNotes(result.gaps)}</div>
			{:else if result.state === 'missing'}
				<div class="answer-state" data-state="missing">{explorerMissingSentence(result.ledger)}</div>
			{:else if result.state === 'unreachable'}
				<div class="answer-state warn" data-state="unreachable">{explorerUnreachableSentence(result.ledger, result.at, result.fault)}</div>
			{:else if result.state === 'refused'}
				<div class="answer-state" data-state="refused">{refusedSentence(result.because, data.number_format)}{#if result.because.kind === 'engine-error'}<pre>{result.because.message}</pre>{/if}</div>
			{/if}
		{/key}
	</div>
	<div id="data-explorer-shape" data-console-panel-id="data-explorer-shape" data-workbench-region="chart" role="tabpanel" aria-labelledby="explorer-tab-chart" hidden={activeResultTab !== 'chart'}>
		<h2 class="sr-only">The answer, drawn</h2>
		<ShapePanel
			{chart}
			columns={drawnAnswer?.columns ?? []}
			rows={(drawnAnswer?.rows ?? []) as Row[]}
			lostDays={drawnAnswer?.gaps.flatMap((gap) => gap.lostDays) ?? []}
			bounds={shapeBounds}
			floorHeight={data.console.chart_height}
			noteCount={chartNoteCount}
			slotsPerLine={roleSlots}
			capped={drawnAnswer?.capped ?? false}
			maxRows={config.max_rows}
			narrowBelow={data.frame.breakpoints_px[0]}
			onRoles={chooseRole}
			placeholder={drawnAnswer === null ? chartState : null}
		/>
	</div>
</div>
</div>

<!-- What the drawing holds while no answer is there to draw: each state keeps its own words, and the
     role row above it keeps its slots. -->
{#snippet chartState()}
	{#key running ? 'loading' : result?.state ?? 'idle'}
		{#if running}
			<Reserved panelState="loading" height={data.console.chart_height} width={data.console.chart_width}
				name="data-explorer-shape" label="The answer, drawn" localShimmerAfterMs={data.console.shimmer_after_ms}>
				{#snippet children()}{/snippet}
			</Reserved>
		{:else if result === null}
			<div class="answer-state" data-explorer-idle>Run a question, and its answer can be drawn here.</div>
		{:else if result.state === 'quiet'}
			<div class="answer-state" data-state="quiet">No rows, so nothing to draw.</div>
		{:else if result.state === 'refused'}
			<div class="answer-state" data-state="refused">The question did not run, so nothing to draw.</div>
		{:else if result.state !== 'ok'}
			<div class="answer-state" class:warn={result.state === 'unreachable'} data-state={result.state}>{result.state === 'missing' ? explorerMissingSentence(result.ledger) : result.state === 'unreachable' ? 'The data could not be fetched, so nothing to draw.' : 'The answer did not arrive, so nothing to draw.'}</div>
		{/if}
	{/key}
{/snippet}

<style>
	/* The workbench is a tool, so it has the whole window and no card edge: the
	   strip's rule above it is its top edge, and a border at the window's edge
	   would frame nothing.

	   The result region's floor is the least room its parts need, each height
	   written once here and read by the Chart tab too: the strip, the role row,
	   and the drawing's floor - the main figure's line, the plot at
	   `console.chart_height`, the room its readout takes, and the comparison's
	   line. A window too short for it scrolls the page, never the plot. */
	.workbench {
		overflow-x: clip;
		background: var(--color-bg);
		--strip-height: calc(var(--workbench-control) + 2 * var(--space-1));
		--role-row-height: calc(var(--role-lines) * var(--workbench-control) + (var(--role-lines) - 1) * var(--space-1) + 2 * var(--space-1));
		--lede-line: var(--leading-xl);
		--comparison-line: var(--leading-base);
		--readout-line: var(--console-small-leading);
		--readout-room: calc(var(--space-3) + var(--space-1) + var(--space-2) + 3 * var(--readout-line));
		--drawing-floor: calc(var(--lede-line) + var(--space-3) + var(--idle-height) + var(--readout-room) + var(--comparison-line) + var(--space-3));
		--result-floor: calc(var(--strip-height) + var(--role-row-height) + var(--drawing-floor));
	}

	.workbench > :global([data-console-panel-id]) {
		background: var(--color-surface);
		min-block-size: 0;
	}

	.question-panel { display: grid; }
	:global([data-workbench-region='editor'] [data-window-control] .choice-tiles) {
		gap: 0;
	}

	:global([data-workbench-region='editor'] [data-window-control] .choice-tile) {
		min-block-size: var(--workbench-control);
		min-inline-size: var(--workbench-control);
		border-radius: 0;
	}

	:global([data-workbench-region='editor'] [data-window-control] .choice-tile:first-child) {
		border-start-start-radius: var(--radius-md);
		border-end-start-radius: var(--radius-md);
	}

	:global([data-workbench-region='editor'] [data-window-control] .choice-tile:last-child) {
		border-start-end-radius: var(--radius-md);
		border-end-end-radius: var(--radius-md);
	}

	.date-fields {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: end;
		min-inline-size: 0;
		overflow: hidden;
	}

	.date-fields label,
	.editor-actions label {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: var(--workbench-control);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}

	input,
	button,
	.how-to,
	.run-button {
		max-inline-size: 100%;
		min-inline-size: 0;
		min-block-size: var(--workbench-control);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-md);
		background: var(--color-surface);
		color: var(--color-text);
		padding-inline: var(--space-3);
		font: inherit;
	}

	:global([data-workbench-region='editor'] [data-window-control]),
	:global([data-workbench-region='questions'] .question-strip button),
	:global([data-workbench-region='questions'] .question-strip summary),
	:global([data-workbench-region='questions'] .history-list summary) {
		min-block-size: var(--workbench-control);
	}

	/* The strip takes the room the links leave and stays one line from 640 px, so a saved
	   question folds an example away instead of making the row taller. */
	:global([data-workbench-region='questions'] .question-strip) {
		flex: 1 1 0;
		min-inline-size: 0;
		margin-block: 0;
	}

	:global([data-workbench-region='questions'] .question-strip button) {
		min-inline-size: 0;
		max-inline-size: 100%;
		overflow: visible;
	}

	.run-button {
		display: flex;
		gap: var(--space-2);
		align-items: center;
		border-color: var(--color-accent);
		background: var(--color-accent);
		color: var(--color-on-accent);
		font-weight: 600;
	}

	.run-button[aria-disabled='true'] {
		opacity: 0.75;
	}

	.run-shortcut {
		font-family: var(--font-data);
		font-size: var(--text-xs);
		font-weight: 400;
	}

	.run-words {
		display: grid;
	}

	.run-words > span {
		grid-area: 1 / 1;
	}

	.hidden-word {
		opacity: 0;
	}

	[data-workbench-region='questions'] {
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		min-block-size: calc(var(--workbench-control) + 2 * var(--space-1));
		padding-inline: var(--space-3);
		border-block-end: 1px solid var(--color-rule);
	}

	/* History's list hangs from this group's end, so nothing here may clip it. */
	.question-links {
		flex: none;
		position: relative;
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: var(--space-2);
		min-inline-size: 0;
	}

	.how-to {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		text-decoration: none;
		font-size: var(--text-sm);
	}

	.question-grid { display: grid; grid-template-columns: minmax(0, 1fr); }
	.editor-stack { display: grid; align-content: start; }
	.state { margin: 0; padding-inline: var(--space-3); color: var(--color-text-secondary); }
	.gap-note { margin: var(--space-1) 0 0; }
	.warn { color: var(--band-low); }
	.answer-state { min-block-size: 0; block-size: 100%; display: grid; place-items: center; padding: var(--space-6); color: var(--color-text-secondary); background: var(--tint-neutral); }
	.answer-state pre { max-inline-size: 100%; overflow-x: auto; white-space: pre; font-family: var(--font-data); color: var(--code-string); }
	.question-grid.wide { grid-template-columns: minmax(12rem, 1fr) minmax(0, 4fr) minmax(12rem, 1fr); grid-template-rows: 1fr; }

	/* A region's content never sets its size: a long ledger list, a long
	   question or a thousand rows scroll inside the region that holds them. */
	[data-workbench-region='ledgers'],
	[data-workbench-region='columns'] {
		contain: size;
		min-block-size: 0;
		overflow: auto;
		border-inline-end: 1px solid var(--color-rule);
		padding: var(--space-3);
	}

	/* A rail is a <details>, and a percentage height inside one does not resolve: a list
	   sized to the rail grew with its rows instead, and the rail scrolled heading and all.
	   So each list is placed against the rail's own box, which takes its height from the
	   window, and only the list's rows scroll. */
	.rail-region {
		position: relative;
	}

	.rail-region > :global(.ledger-list),
	.rail-region > :global(.column-list) {
		position: absolute;
		inset: var(--space-3);
		block-size: auto;
	}

	.rail-region > summary {
		display: none;
		min-block-size: var(--workbench-control);
		align-items: center;
		padding-inline: var(--space-3);
		color: var(--color-text);
		font-size: var(--text-sm);
		list-style: none;
	}

	.rail-region > summary::-webkit-details-marker {
		display: none;
	}

	[data-workbench-region='columns'] {
		border-inline: 1px solid var(--color-rule) 0;
	}

	[data-workbench-region='editor'] {
		padding: var(--space-3);
	}

	.editor-head {
		min-block-size: var(--workbench-control);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}

	/* One line: the words at its start are cut short before any button moves
	   or wraps, because a heading line that wraps after a click moves the
	   region under it. */
	.editor-head > label {
		flex: 0 1000 auto;
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.editor-actions {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-inline-start: auto;
		flex: 0 0 min(100%, 32rem);
		justify-content: flex-end;
	}

	.editor-actions > :global(*) {
		flex: none;
	}

	/* While a question is named, the name field is the one part of the group
	   that gives way, so Keep, Cancel and Run keep their size and place. It
	   starts from nothing and takes the room the buttons leave; the field's
	   percentage width lets it shrink to its 3rem floor. */
	.editor-actions > label {
		flex: 1 1 0;
	}

	.editor-actions label input {
		flex: 1 1 auto;
		inline-size: 100%;
		min-inline-size: 3rem;
	}

	.editor-actions button,
	.result-actions :global(button),
	.result-actions :global(.choice-tile) {
		font-size: var(--text-sm);
		font-weight: 400;
		letter-spacing: normal;
		text-transform: none;
	}

	.editor-actions .run-button {
		font-weight: 600;
	}

	/* The strip is one line from 640 px and two below it, in both tabs: the tabs, then the open
	   tab's own controls. Its rule is drawn inside its box, so the box is the lines alone, and so
	   is the region's own rule above it, so the region's box is exactly its rows. */
	.result-region {
		contain: size;
		display: grid;
		grid-template-rows: var(--strip-height) minmax(0, 1fr);
		min-block-size: 0;
		box-shadow: inset 0 1px 0 var(--color-rule);
		background: var(--color-bg);
	}

	.result-tabs {
		display: flex;
		flex-wrap: nowrap;
		align-items: stretch;
		gap: var(--space-2);
		padding-inline: var(--space-3);
		box-shadow: inset 0 -1px 0 var(--color-rule);
		min-inline-size: 0;
	}

	.result-tabs > [role='tab'] {
		flex: none;
		min-block-size: var(--workbench-control);
		border: 0;
		border-block-end: 3px solid transparent;
		border-radius: 0;
		background: transparent;
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		font-weight: 600;
	}

	.result-tabs > [role='tab'][aria-selected='true'] {
		border-block-end-color: var(--console-info);
		color: var(--color-text);
	}

	/* The open tab's controls take all the room after the tabs, so their box is the same whichever
	   tab is open and only what stands in it changes. */
	.result-actions {
		flex: 1 1 auto;
		display: flex;
		flex-wrap: nowrap;
		align-self: center;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
		min-inline-size: 0;
	}

	.result-region > [role='tabpanel'] {
		min-block-size: 0;
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		background: var(--color-surface);
	}

	.result-region > [role='tabpanel'][hidden] {
		display: none;
	}

	/* Where the tiles are wider than their line, the group scrolls sideways inside itself from its
	   first tile, and the page never scrolls with it. */
	.shape-actions {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;
	}
	.shape-actions :global(.choice-tiles) { flex-wrap: nowrap; }
	.shape-actions :global(.choice-tile) { flex: none; min-block-size: var(--workbench-control); }

	/* From the wide breakpoint the workbench fills the window: the question
	   above, the answer and the chart side by side below, each half taking the
	   share the other leaves. The value matches `frame.breakpoints_px[1]`, which
	   a media query cannot read. */
	@media (min-width: 1024px) {
		/* Query controls keep their configured room; the answer takes the rest.
		   Propagate both minimums so a short window scrolls the document instead
		   of painting a result over the shared footer. */
		.workbench {
			flex: 1 1 0;
			min-block-size: min-content;
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: max-content minmax(var(--result-floor), 1fr);
		}

		.workbench > :global([data-console-panel-id='data-explorer-ask']) {
			grid-column: 1 / -1;
		}

		.question-panel {
			block-size: 100%;
			grid-template-rows: auto minmax(0, 1fr);
		}

		.editor-stack {
			display: flex;
			flex-direction: column;
			min-block-size: 0;
			overflow: hidden;
		}

		.editor-stack > .state,
		.editor-stack > :global([data-workbench-region='status']) {
			flex: none;
		}

		[data-workbench-region='editor'] {
			flex: 1 1 0;
			display: grid;
			grid-template-rows: auto 1fr;
		}

		.result-region { min-block-size: 0; }
	}

	/* Below it the regions stack in one column and the page scrolls: their
	   smallest useful sizes add up to more than one screen. */
	@media (max-width: 1023px) {
		.run-shortcut {
			display: none;
		}
		[data-workbench-region='ledgers'],
		[data-workbench-region='columns'] {
			block-size: var(--workbench-control);
			padding: 0;
			overflow: visible;
			border-inline: 0;
			border-block: 1px solid var(--color-rule);
		}

		.rail-region > summary {
			display: flex;
		}

		.rail-region[open] {
			block-size: calc(var(--workbench-control) + var(--editor-lines) * var(--workbench-field-leading) + 2 * var(--space-3));
			overflow: auto;
		}

		/* The question is rounded up to a whole pixel, because the answer under it
		   is one window tall and the browser scrolls and sizes the page in whole
		   pixels. Its text lines are not whole pixels tall, so left to its content
		   it ends between two pixels: the answer could never fill the window
		   exactly, and the page's foot would lie past the last pixel a scroll
		   reaches. A browser without `calc-size()` keeps the content's height. */
		.workbench > :global([data-console-panel-id='data-explorer-ask']) {
			block-size: calc-size(auto, round(up, size, 1px));
		}

		.rail-region[open] > :global(.ledger-list),
		.rail-region[open] > :global(.column-list) {
			inset: var(--workbench-control) 0 0;
			padding: var(--space-3);
		}

		.rail-region:not([open]) > :global(.ledger-list),
		.rail-region:not([open]) > :global(.column-list) {
			display: none;
		}
		.result-region { min-block-size: max(100svh, var(--result-floor)); }
	}

	@media (max-width: 639px) {
		.workbench {
			--strip-height: calc(2 * var(--workbench-control) + 3 * var(--space-1));
		}
		/* The strip takes two lines in both tabs: the tabs, then the open tab's own controls, which
		   need the phone's whole width. Its box is the same whichever tab is open. */
		.result-tabs {
			display: grid;
			grid-template-columns: auto auto minmax(0, 1fr);
			grid-template-rows: calc(var(--workbench-control) + var(--space-1)) calc(var(--workbench-control) + 2 * var(--space-1));
			column-gap: var(--space-2);
		}
		.result-actions {
			grid-row: 2;
			grid-column: 1 / -1;
		}
		/* Two lines that hold whatever face the system draws: the two short controls,
		   Questions and History, share the first, and the long how-to link has the
		   second to itself, so no line is filled to within a few pixels. The links
		   group dissolves into this grid, so History's list hangs from the row's end. */
		[data-workbench-region='questions'] {
			position: relative;
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-rows: var(--workbench-control) var(--workbench-control);
			align-items: stretch;
		}
		.question-links {
			display: contents;
		}
		:global([data-workbench-region='questions'] .question-strip) {
			grid-area: 1 / 1;
		}
		:global([data-workbench-region='questions'] .history-list) {
			grid-area: 1 / 2;
		}
		.question-panel :global([data-workbench-region='questions'] .history-list[open] .history-menu) {
			inset-inline-end: var(--space-3);
		}
		.how-to {
			grid-area: 2 / 1 / 3 / -1;
			justify-self: start;
		}
		:global([data-workbench-region='questions'] .question-strip summary),
		:global([data-workbench-region='questions'] .history-list summary),
		.how-to {
			box-sizing: border-box;
			block-size: var(--workbench-control);
			white-space: nowrap;
		}
		:global([data-workbench-region='questions'] .question-strip summary),
		.how-to {
			overflow: hidden;
			text-overflow: ellipsis;
		}
		.date-fields {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.editor-head {
			flex-wrap: wrap;
		}
		.editor-actions {
			flex: 1 1 100%;
			flex-wrap: wrap;
			justify-content: flex-end;
		}
		/* Run holds its place at the end of the group's first line in every state: the
		   name field and Copy question take a whole line of their own beneath it, so a
		   wider face can never push Run down, and a name has the phone's full width. */
		.editor-actions > label,
		.editor-actions > .copy-question {
			order: 1;
			flex: 1 1 100%;
		}
	}
</style>
