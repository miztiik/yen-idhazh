/** How far into its sentence is the voice, from 0 to 1? */

import { lengthInSeconds } from './measure-loudness';
import type { Heard, ReadingState } from './read-stories-aloud';

/** From the sound where it can be measured, else from the words already said; a finished story is whole. */
export function shareOfSentence(
	heard: Heard | null,
	reading: Pick<ReadingState, 'status' | 'sentences' | 'sentence' | 'word'> | null
): number {
	if (!reading) return 0;
	if (reading.status === 'between' || reading.status === 'ended') return 1;
	if (heard) return Math.min(1, heard.seconds / lengthInSeconds(heard.loudness));
	const text = reading.sentences[reading.sentence]?.text;
	return reading.word && text ? reading.word.to / text.length : 0;
}
