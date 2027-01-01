/** What does this browser say about running more than one processor thread? */
import type { ThreadBrowser } from '../../../../packages/curious-chat/src/start-on-threads';
import { browserStorage } from './mark-model-loads';

export function readThreadBrowser(): ThreadBrowser {
	return {
		isolated: crossOriginIsolated,
		cores: navigator.hardwareConcurrency || 1,
		userAgent: navigator.userAgent,
		storage: browserStorage()
	};
}
