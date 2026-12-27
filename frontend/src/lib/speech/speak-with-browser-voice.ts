/** How does the browser's own voice read one sentence? */

export type SpokenEvents = {
	/** The word now being said, as characters [from, to) of the sentence. */
	word(from: number, to: number): void;
	end(): void;
	fail(): void;
};

export type BrowserVoice = {
	speak(text: string, rate: number, events: SpokenEvents): void;
	stop(): void;
};

export function createBrowserVoice(): BrowserVoice | null {
	const synthesis = globalThis.speechSynthesis;
	if (!synthesis) return null;
	// Held so the browser cannot discard it, and its events, while it speaks.
	let current: SpeechSynthesisUtterance | null = null;
	return {
		speak(text, rate, events) {
			synthesis.cancel();
			const utterance = new SpeechSynthesisUtterance(text);
			utterance.rate = rate;
			utterance.onboundary = (event) => {
				if (current !== utterance || event.name !== 'word') return;
				const space = text.indexOf(' ', event.charIndex);
				const length = event.charLength || (space < 0 ? text.length : space) - event.charIndex;
				events.word(event.charIndex, event.charIndex + length);
			};
			utterance.onend = () => {
				if (current === utterance) events.end();
			};
			utterance.onerror = (event) => {
				if (current === utterance && event.error !== 'canceled' && event.error !== 'interrupted') events.fail();
			};
			current = utterance;
			synthesis.speak(utterance);
		},
		stop() {
			current = null;
			synthesis.cancel();
		}
	};
}
