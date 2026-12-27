/** How the local speech page downloads one model and keeps it in the browser cache. */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';

export type BrowserSpeechDownload = {
	received: number;
	total: number | null;
};

export type BrowserSpeechModel = {
	bytes: Uint8Array;
	cached: boolean;
};

async function openCache(name: string): Promise<Cache | null> {
	if (!('caches' in globalThis)) return null;
	try {
		return await caches.open(name);
	} catch (error) {
		console.warn('[browser-speech] The model cache could not be opened.', error);
		return null;
	}
}

async function readDownload(
	response: Response,
	onDownload?: (progress: BrowserSpeechDownload) => void
): Promise<Uint8Array> {
	const declared = response.headers.get('content-length');
	const parsed = declared === null ? null : Number(declared);
	const total = parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
	if (response.body === null) {
		const bytes = new Uint8Array(await response.arrayBuffer());
		onDownload?.({ received: bytes.byteLength, total: total ?? bytes.byteLength });
		return bytes;
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let received = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		if (value === undefined) continue;
		chunks.push(value);
		received += value.byteLength;
		onDownload?.({ received, total });
	}
	const bytes = new Uint8Array(received);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/** The page asks only this configured static asset for a model. Text never enters the request. */
export async function loadBrowserSpeechModel(
	config: BrowserSpeechConfig,
	onDownload?: (progress: BrowserSpeechDownload) => void
): Promise<BrowserSpeechModel> {
	const cache = await openCache(config.cache_name);
	const held = cache === null ? undefined : await cache.match(config.model_url);
	if (held !== undefined) {
		const bytes = new Uint8Array(await held.arrayBuffer());
		onDownload?.({ received: bytes.byteLength, total: bytes.byteLength });
		return { bytes, cached: true };
	}

	const response = await fetch(config.model_url, {
		cache: 'no-store',
		credentials: 'omit',
		mode: 'cors',
		referrerPolicy: 'no-referrer'
	});
	if (!response.ok) {
		throw new Error(`The voice model download failed with HTTP ${response.status}.`);
	}
	const kept = cache === null ? null : response.clone();
	const bytes = await readDownload(response, onDownload);
	if (bytes.byteLength === 0) throw new Error('The voice model download was empty.');
	if (cache !== null && kept !== null) {
		try {
			await cache.put(config.model_url, kept);
		} catch (error) {
			console.warn('[browser-speech] The downloaded model was not kept on this device.', error);
		}
	}
	return { bytes, cached: false };
}

export async function browserSpeechModelIsCached(config: BrowserSpeechConfig): Promise<boolean> {
	const cache = await openCache(config.cache_name);
	return cache !== null && (await cache.match(config.model_url)) !== undefined;
}

export async function clearBrowserSpeechModel(config: BrowserSpeechConfig): Promise<boolean> {
	if (!('caches' in globalThis)) return false;
	return caches.delete(config.cache_name);
}
