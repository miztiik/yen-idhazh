/** How does one tap let the page make sound later, after a wait? */
import { encodeWav } from './encode-sentence-audio';

// iOS lets sound start only inside a tap, for the audio element and the browser's voice alike.
export function unlockSound(audio: HTMLAudioElement, sampleRate: number): HTMLAudioElement {
	audio.src = URL.createObjectURL(encodeWav(new Float32Array(1), sampleRate));
	void audio.play()?.catch(() => {});
	globalThis.speechSynthesis?.speak(new SpeechSynthesisUtterance(''));
	return audio;
}
