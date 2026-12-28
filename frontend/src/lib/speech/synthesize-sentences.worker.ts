/** What samples and word weights does one sentence make, in the voice asked for? */
import '$lib/configure-browser-validation';
import { readVoiceTunings, tuneSentence, type VoiceTuning } from './apply-voice-tuning';
import { VoiceRequestSchema, type VoiceReply, type VoiceRequest, type WorkerConfig } from './declare-voice-messages';
import { chooseWordSounds } from './choose-word-sounds';
import { fetchVoiceFiles, isStored, type Progress } from './fetch-voice-files';
import { loadUnlistedWordReader } from './load-unlisted-word-reader';
import { weighWords } from './time-words';
import { createEngine, relaxedSimdSupported, type PdnEngine } from './vendor/mesm-tts/engine/pdn.mjs';
import { g2p } from './vendor/mesm-tts/frontend/misaki_lite.mjs';
import { parsePlx2 } from './vendor/mesm-tts/frontend/plx2.mjs';
import { loadTokenizer, tokenize } from './vendor/mesm-tts/frontend/tokenizer.mjs';

type Runtime = { wasm: Uint8Array; relaxed: boolean; tunings: Map<string, VoiceTuning> };

let config: WorkerConfig;
let runtime: Runtime | null = null;
let loaded: { voice: string; engine: PdnEngine } | null = null;
let turn: Promise<void> = Promise.resolve();
const downloads = new Map<string, Promise<Uint8Array>>();
const held = new Set<string>();

function post(reply: VoiceReply, transfer: Transferable[] = []): void {
	self.postMessage(reply, { transfer });
}

const address = (file: string) => `${config.voice_base_url}${file}`;
const voiceFile = (voice: string) => `web/voices/${voice}.pdn`;
// One message per whole percent, not one per network chunk.
function report(voice: string): Progress {
	let shown = -1;
	return (received, total) => {
		const percent = total > 0 ? Math.floor((received / total) * 100) : 0;
		if (percent === shown) return;
		shown = percent;
		post({ type: 'downloading', voice, received, total });
	};
}

async function postCatalogue(): Promise<void> {
	const voices = await Promise.all(config.voices.map(async (id) => ({
		id,
		bytes: runtime?.tunings.get(id)?.bytes ?? null,
		ready: held.has(id) || (await isStored(config.cache_name, address(voiceFile(id))))
	})));
	post({ type: 'catalogue', voices });
}

function downloadVoice(voice: string): Promise<Uint8Array> {
	let pending = downloads.get(voice);
	if (!pending) {
		pending = fetchVoiceFiles(config.cache_name, [address(voiceFile(voice))], report(voice)).then(([bytes]) => {
			held.add(voice);
			return bytes!;
		});
		downloads.set(voice, pending);
		pending.catch(() => downloads.delete(voice));
	}
	return pending;
}

// The publisher's compact guesser, fetched only if eSpeak NG cannot load.
async function loadGuesser() {
	const files = ['web/v3/frontend/us.plx2', 'web/v3/frontend/plx2_nn.wasm'];
	const [lexicon, wasm] = await fetchVoiceFiles(config.cache_name, files.map(address), () => {});
	return parsePlx2(lexicon!, { wasmBytes: wasm! });
}

async function startRuntime(voice: string): Promise<Uint8Array> {
	const relaxed = relaxedSimdSupported();
	const files = [
		`web/pv/engine/${relaxed ? 'pdn_r' : 'pdn'}.wasm`,
		'web/v2/frontend/us_gold.fc.txt',
		'web/v2/frontend/us_silver.fc.txt',
		'web/v3/frontend/tokenizer.json',
		'voices.json',
		voiceFile(voice)
	];
	// eSpeak NG is GPL, so it is loaded from its own host and never built into this site.
	const [[wasm, gold, silver, tokenizer, voices, pdn], unlisted] = await Promise.all([
		fetchVoiceFiles(config.cache_name, files.map(address), report(voice)),
		loadUnlistedWordReader(config.espeak_module_url, loadGuesser)
	]);
	const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
	chooseWordSounds(decode(gold!), decode(silver!), unlisted);
	await loadTokenizer(JSON.parse(decode(tokenizer!)));
	runtime = { wasm: wasm!, relaxed, tunings: readVoiceTunings(decode(voices!), config.voices) };
	downloads.set(voice, Promise.resolve(pdn!));
	held.add(voice);
	return pdn!;
}

async function engineFor(voice: string): Promise<PdnEngine> {
	if (loaded?.voice === voice) return loaded.engine;
	const pdn = runtime ? await downloadVoice(voice) : await startRuntime(voice);
	const engine = await createEngine(pdn, { wasm: runtime!.wasm, relaxed: runtime!.relaxed, warmup: true });
	loaded = { voice, engine };
	await postCatalogue();
	return engine;
}

/** A sentence longer than the model's window is cut at the last word break before the limit. */
function fitPhonemes(phonemes: string, limit: number): string[] {
	const pieces: string[] = [];
	let rest = phonemes;
	while (rest.length > limit) {
		const space = rest.lastIndexOf(' ', limit);
		const cut = space > 0 ? space : limit;
		pieces.push(rest.slice(0, cut));
		rest = rest.slice(cut).trimStart();
	}
	return [...pieces, rest];
}

async function synthesize({ id, voice, text, first, last }: Extract<VoiceRequest, { type: 'synthesize' }>): Promise<void> {
	let stage: 'download' | 'speech' = 'download';
	try {
		const engine = await engineFor(voice);
		stage = 'speech';
		const limit = Math.min(config.max_phonemes, engine.cfg.text.max_pos - 2);
		const pieces = fitPhonemes(await g2p(text), limit).map((piece) => engine.synth(tokenize(piece), 1));
		const samples = await tuneSentence(pieces, runtime!.tunings.get(voice), first, last);
		const words = await weighWords(text, g2p, config.pause_weight);
		post({ type: 'sentence', id, samples, words }, [samples.buffer]);
	} catch (error) {
		post({ type: 'failed', id, stage, message: error instanceof Error ? error.message : String(error) });
	}
}

async function fetchAhead(voice: string): Promise<void> {
	try {
		await downloadVoice(voice);
		await postCatalogue();
		post({ type: 'fetched', voice, failed: null });
	} catch (error) {
		post({ type: 'fetched', voice, failed: String(error) });
	}
}

self.onmessage = ({ data }: MessageEvent<unknown>) => {
	const request = VoiceRequestSchema.parse(data);
	if (request.type === 'configure') config = request.config;
	// A background download must not wait behind sentences, nor hold them up.
	else if (request.type === 'fetch') void fetchAhead(request.voice);
	else turn = turn.then(() => synthesize(request));
};
