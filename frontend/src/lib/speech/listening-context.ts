/** What does the site's listening session offer to the pages and buttons inside it? */
import type { ReadingStory } from './read-stories-aloud';

export const LISTENING = Symbol('listening');

export type ListeningPage = {
	date: string;
	/** The page's stories, in the order it shows them. */
	stories: readonly ReadingStory[];
	/** Draws a story's card if the pager has not reached it yet. */
	reveal(id: string): Promise<void>;
};

export type Listening = {
	readonly supported: boolean;
	/** True until a voice is kept on this device. */
	readonly firstUse: boolean;
	/** The story being read, or about to be. */
	readonly story: string | null;
	readonly playing: boolean;
	press(story: ReadingStory): void;
	pressAll(): void;
	/** Adopts the page on screen; returns its own removal. */
	show(page: ListeningPage): () => void;
	moved(route: string | null, date: string | undefined): void;
};
