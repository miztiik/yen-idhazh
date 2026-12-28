/** Which conversation does this tab keep while the reader is on other pages? */
import type { Conversation } from './hold-conversation.svelte';

let kept: Conversation | null = null;

/** The conversation this tab has kept; null until the chat page is first opened. */
export function keptConversation(): Conversation | null {
	return kept;
}

/** The tab's conversation, started on the first visit; a full reload starts a new one. */
export function keepConversation(start: () => Conversation): Conversation {
	return (kept ??= start());
}
