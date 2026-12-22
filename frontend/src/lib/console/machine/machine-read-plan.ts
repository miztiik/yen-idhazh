/** Name only the native questions and fixed UTC inputs drawn by the active Hardware tab. */
import type { Range } from '../queries/window';
import type { CoalescedAsk } from '../coalesce-ledger-queries';
import { PANEL_QUERIES } from './records';
import { MACHINE_TABS, type MachineTabId } from './tabs';

export function machineReadPlan(tab: MachineTabId, window: Range, widest: Range): CoalescedAsk[] {
	const panels = MACHINE_TABS.find((entry) => entry.id === tab)?.panels ?? [];
	const questions = new Map(panels.flatMap((id) => PANEL_QUERIES[id].map((query) => [query.name, query] as const)));
	return [...questions.values()].map((query) => ({
		id: query.name, query, range: query.span === 'widest' ? widest : window
	}));
}
