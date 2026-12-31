/** Existing glyph identities name console destinations, never their health. */
import type { ConsoleDestinationId } from './console-destinations';
import type { IconId } from '../icons/generated';

export const ROUTE_GLYPHS = {
	pipelines: 'pipelines',
	operations: 'activity',
	model: 'summaries',
	machine: 'hardware',
	judgement: 'judgement',
	voices: 'voices',
	thinkle: 'lab',
	'data-explorer': 'ledgers'
} as const satisfies Record<ConsoleDestinationId, IconId>;
