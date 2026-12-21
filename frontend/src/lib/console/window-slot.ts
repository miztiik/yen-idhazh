/** Share one mounted preset and the active route's control and provenance. */
import { getContext, onDestroy, setContext } from 'svelte';
import type { WindowChoice } from './window-preference';
import type { ConsoleDestinationId } from './console-destinations';
import type { SourceNote } from './source-notes';

export interface SourceRefresh {
	readonly label: string;
	readonly busy: boolean;
	readonly blocked: boolean;
	readonly warning?: string;
	run(): void;
}

/** What the control reads off the route under it.
 *
 * Getters rather than values, so the control follows the route's own state for
 * as long as the route is on the page instead of a copy taken when it opened.
 */
export interface WindowSource {
	/** Read these getters only while this route owns the layout. */
	readonly route: ConsoleDestinationId;
	readonly days: number;
	readonly presets: readonly number[];
	/** True while the route is fetching what the window reaches into. */
	readonly busy: boolean;
	/** False until a browser has run the route. */
	readonly ready: boolean;
	/** Additional source context, separate from the window on display. */
	readonly sourceNotes?: readonly SourceNote[];
	readonly sourceStatus?: string;
	readonly sourceError?: string;
	/** Optional horizontal tab label shown in the top bar breadcrumb on tabbed routes. */
	readonly activeTabLabel?: string | null;
	/** The Explorer refreshes its own registry, never the panel reader. */
	readonly refresh?: SourceRefresh;
	onChange(days: number): void;
}

export interface RouteSourceNotes {
	route: ConsoleDestinationId;
	read(): readonly SourceNote[];
}

/** Where a route hands its window. */
interface WindowSlot {
	choice: WindowChoice;
	utcDay(): string | null;
	generation(includesLive: boolean): number;
	fill(source: WindowSource): void;
	/** Empty the slot, but only if it still holds this source. */
	clear(source: WindowSource): void;
	register(notes: RouteSourceNotes): () => void;
}

const SLOT = Symbol('console-window');

/** A plain holder prevents an outgoing teardown from clearing its replacement. */
export function provideWindowSlot(
	show: (source: WindowSource | null) => void,
	choice: WindowChoice,
	utcDay: () => string | null,
	generation: WindowSlot['generation'],
	showNotes: (notes: readonly RouteSourceNotes[]) => void
): void {
	let holder: WindowSource | null = null;
	const notes = new Set<RouteSourceNotes>();
	setContext<WindowSlot>(SLOT, {
		choice,
		utcDay,
		generation,
		fill(source) {
			holder = source;
			show(source);
		},
		clear(source) {
			if (holder !== source) return;
			holder = null;
			show(null);
		},
		register(entry) {
			notes.add(entry);
			showNotes([...notes]);
			return () => {
				notes.delete(entry);
				showNotes([...notes]);
			};
		}
	});
}

/** The mounted layout keeps this choice when its route changes. */
export function useWindowChoice(): WindowChoice {
	const slot = getContext<WindowSlot | undefined>(SLOT);
	if (slot === undefined) throw new Error('A console route needs the layout window slot.');
	return slot.choice;
}

export function useConsoleUtcDay(): () => string | null {
	const slot = getContext<WindowSlot | undefined>(SLOT);
	if (slot === undefined) throw new Error('A console route needs the layout window slot.');
	return slot.utcDay;
}

export function useTelemetryGeneration(includesLive = true): () => number {
	const slot = getContext<WindowSlot | undefined>(SLOT);
	return () => slot?.generation(includesLive) ?? 0;
}

/** A nested panel may report its own answers without replacing the route's window. */
export function registerSourceNotes(route: ConsoleDestinationId, read: RouteSourceNotes['read']): void {
	const slot = getContext<WindowSlot | undefined>(SLOT);
	if (slot !== undefined) onDestroy(slot.register({ route, read }));
}

/** Hand the route's window to the layout, for as long as the route is mounted.
 *
 * A move between routes mounts the next route and destroys the last, and the
 * order of those two is not promised - which is why `clear` names the source
 * it is clearing, so the last route cannot empty a slot the next one filled.
 */
export function fillWindowSlot(source: WindowSource): void {
	const slot = getContext<WindowSlot | undefined>(SLOT);
	if (slot === undefined) return;
	slot.fill(source);
	onDestroy(() => slot.clear(source));
}
