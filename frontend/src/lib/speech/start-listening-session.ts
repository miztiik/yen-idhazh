/** How is the reading player put together on a published page? */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import { mount } from 'svelte';
import ListenDock from '../components/ListenDock.svelte';
import { bindMediaControls } from './bind-media-controls';
import { connectVoiceWorker } from './connect-voice-worker';
import { locateStoryText } from './locate-story-text';
import { readAlong } from './read-along';
import { createStoryReader } from './read-stories-aloud';
import { rememberChoices, rememberedChoice } from './remember-voice-choice';
import { createBrowserVoice } from './speak-with-browser-voice';

export type ListeningSession = ReturnType<typeof startListeningSession>;

export function startListeningSession(
	config: BrowserSpeechConfig,
	audio: HTMLAudioElement,
	reveal: (id: string) => Promise<void>
) {
	const runs = config.enabled && typeof Worker === 'function' && typeof WebAssembly === 'object';
	const reader = createStoryReader({
		config,
		audio,
		unlocked: true,
		connect: runs ? connectVoiceWorker(config) : null,
		browserVoice: createBrowserVoice(),
		choice: rememberedChoice()
	});
	rememberChoices(reader);
	bindMediaControls(reader, document.title);
	const follower = readAlong(reader, locateStoryText(reader, reveal), config.follow_band);
	mount(ListenDock, { target: document.body, props: { reader, config, readAlong: follower } });
	window.addEventListener('pagehide', () => reader.stop());
	return { reader, follower };
}
