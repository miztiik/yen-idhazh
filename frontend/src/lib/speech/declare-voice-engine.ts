/** What does the reading player ask of a downloaded voice, and how can one fail? */
import type { SentenceRequest, VoiceStatus } from './declare-voice-messages';
import type { WeightedWord } from './time-words';

export type SentenceAudio = { samples: Float32Array; words: WeightedWord[] };

export type VoiceEvents = {
	downloading(voice: string, received: number, total: number): void;
	catalogue(voices: VoiceStatus[]): void;
};

export type VoiceEngine = {
	synthesize(request: SentenceRequest): Promise<SentenceAudio>;
	/** Downloads a voice without switching to it. */
	fetch(voice: string): Promise<void>;
	close(): void;
};

export type ConnectVoices = (events: VoiceEvents) => VoiceEngine;

export class VoiceError extends Error {
	constructor(message: string, readonly stage: 'download' | 'speech') {
		super(message);
	}
}
