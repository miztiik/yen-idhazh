/** Which lock-screen and headphone controls drive the reader? */
import type { StoryReader } from './read-stories-aloud';

export function bindMediaControls(reader: StoryReader, album: string): () => void {
	if (!('mediaSession' in navigator)) return () => {};
	const actions: [MediaSessionAction, () => void][] = [
		['play', reader.resume],
		['pause', reader.pause],
		['stop', reader.stop],
		['previoustrack', reader.previousStory],
		['nexttrack', reader.nextStory],
		['seekbackward', reader.previousSentence],
		['seekforward', reader.nextSentence]
	];
	for (const [action, handler] of actions) navigator.mediaSession.setActionHandler(action, handler);
	let shown: number | null = null;
	const unsubscribe = reader.subscribe((state) => {
		navigator.mediaSession.playbackState =
			state.story === null ? 'none' : state.wantsPlay ? 'playing' : 'paused';
		if (state.story === shown) return;
		shown = state.story;
		navigator.mediaSession.metadata =
			state.story === null ? null : new MediaMetadata({ title: reader.stories()[state.story]!.title, album });
	});
	return () => {
		unsubscribe();
		for (const [action] of actions) navigator.mediaSession.setActionHandler(action, null);
	};
}
