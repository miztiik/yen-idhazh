/** Existing glyph identities name console destinations, never their health. */
import type { ConsoleDestinationId } from './console-destinations';
import type { IconId } from '../icons/generated';

export const ROUTE_GLYPHS = {
	pipelines: 'workflow',
	operations: 'activity',
	model: 'summaries',
	machine: 'console',
	judgement: 'judgement',
	voices: 'voices',
	'data-explorer': 'ledgers'
} as const satisfies Record<ConsoleDestinationId, IconId>;
