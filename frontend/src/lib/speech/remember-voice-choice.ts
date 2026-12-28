/** Which voice did the listener last pick, and how is the next pick remembered? */
import type { StoryReader } from './read-stories-aloud';

const KEY = 'idhazh-voice';

export function rememberedChoice(): string | undefined {
	try {
		return localStorage.getItem(KEY) ?? undefined;
	} catch {
		// Private windows may refuse storage; the default voice still works.
		return undefined;
	}
}

export function rememberChoices(reader: StoryReader): void {
	let saved: string | null = null;
	reader.subscribe((state) => {
		if (saved !== null && state.choice !== saved) {
			try {
				localStorage.setItem(KEY, state.choice);
			} catch {
				// Not remembered; the choice still applies to this visit.
			}
		}
		saved = state.choice;
	});
}
