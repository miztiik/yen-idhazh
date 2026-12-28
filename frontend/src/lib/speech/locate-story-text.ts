/** Which element on the page shows which part of which story? */
import type { PageText } from './read-along';
import type { StoryReader } from './read-stories-aloud';

export function locateStoryText(reader: StoryReader, reveal: (id: string) => Promise<void>): PageText {
	const card = (id: string) => document.querySelector(`[data-story-id="${CSS.escape(id)}"]`);
	return {
		textFor(story, part) {
			const id = reader.stories()[story]?.id;
			return id ? (card(id)?.querySelector<HTMLElement>(`[data-read-text="${part}"]`) ?? null) : null;
		},
		whereIs(element) {
			const text = element.closest<HTMLElement>('[data-read-text]');
			const id = text?.closest<HTMLElement>('[data-story-id]')?.dataset.storyId;
			const story = id ? reader.stories().findIndex((one) => one.id === id) : -1;
			return story < 0 ? null : { story, part: Number(text!.dataset.readText) };
		},
		async reveal(story) {
			const id = reader.stories()[story]?.id;
			if (id) await reveal(id);
		}
	};
}
