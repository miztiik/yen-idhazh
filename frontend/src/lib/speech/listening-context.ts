/** What does the site's listening session offer to the pages and buttons inside it? */
import type { ReadingStory, Heard } from './read-stories-aloud';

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
	/** The named list being read, such as the top stories; null while the page's own list reads. */
	readonly list: string | null;
	readonly playing: boolean;
	/** Asked to play, but no sound yet. */
	readonly loading: boolean;
	/** The browser's own voice is reading, so nothing can be measured. */
	readonly browserVoice: boolean;
	/** The sentence being read, and how many its story has; 0 of 0 until reading starts. */
	readonly sentence: number;
	readonly sentences: number;
	/** How far, 0 to 1, into that sentence; with `still`, counted by the words already said. */
	sentenceShare(still: boolean): number;
	heard(): Heard | null;
	press(story: ReadingStory): void;
	/** Reads a named list from its start, or pauses and resumes it. */
	pressList(name: string, stories: readonly ReadingStory[]): void;
	pressAll(): void;
	/** Adopts the page on screen; returns its own removal. */
	show(page: ListeningPage): () => void;
	moved(route: string | null, date: string | undefined): void;
};
