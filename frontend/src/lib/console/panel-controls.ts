/** Opt stable panel ids into the actions their route can actually answer. */
import { getContext, onMount, setContext } from 'svelte';
import type { LedgerReach, PanelReadQuery, SliceResult } from '../data/ledger';
import type { DaySpan, LedgerName } from '../data/slice-shapes';

export type { PanelReadQuery };
export type PanelRefresh = 'refreshed' | 'unchanged' | 'unavailable' | 'superseded';

export type PanelQueryDetails = PanelReadQuery & { readonly window?: DaySpan; readonly ledgers?: readonly LedgerName[] };

export interface PanelControls {
	readonly refresh?: () => Promise<PanelRefresh>;
	readonly queries?: readonly PanelQueryDetails[];
}

type ControlsFor = (panelId: string) => PanelControls | undefined;
const PANEL_CONTROLS = Symbol('console panel controls');
const PANEL_CONTROL_SOURCE = Symbol('console panel control source');
type ControlSource = () => PanelControls | undefined;
type RegisterControlSource = (read: ControlSource) => () => void;

export function providePanelControls(controls: ControlsFor): void {
	setContext(PANEL_CONTROLS, controls);
}

export function usePanelControls(): ControlsFor | undefined {
	return getContext(PANEL_CONTROLS);
}

/** A panel can also let the nested reader that owns its rows supply the controls. */
export function providePanelControlSource(register: RegisterControlSource): void {
	setContext(PANEL_CONTROL_SOURCE, register);
}

export function registerPanelControls(read: ControlSource): void {
	const register = getContext<RegisterControlSource | undefined>(PANEL_CONTROL_SOURCE);
	if (register !== undefined) onMount(() => register(read));
}

/** Coalesced panels can share one actual statement; do not show it twice. */
export function panelReadQueries(
	answers: readonly (SliceResult | LedgerReach | 'pending' | undefined)[],
	windows: readonly (DaySpan | null | undefined)[] = []
): readonly PanelQueryDetails[] {
	const queries = new Map<string, PanelQueryDetails>();
	for (const [index, answer] of answers.entries()) {
		if (answer !== undefined && answer !== 'pending' && 'query' in answer && answer.query !== undefined) {
			const { from, to, sql } = answer.query;
			const window = windows[index];
			if (queries.has(sql)) continue;
			queries.set(sql, window == null || (window.from === from && window.to === to)
				? answer.query : { ...answer.query, window: { from: window.from, to: window.to } });
		}
	}
	return [...queries.values()];
}
