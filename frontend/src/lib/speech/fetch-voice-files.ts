/** How do the voice files reach the worker, from the browser's cache when they are there? */

export type Progress = (received: number, total: number) => void;

async function openCache(name: string): Promise<Cache | null> {
	return 'caches' in globalThis ? caches.open(name).catch(() => null) : null;
}

export async function isStored(cacheName: string, url: string): Promise<boolean> {
	const cache = await openCache(cacheName);
	return cache ? (await cache.match(url)) !== undefined : false;
}

export async function fetchVoiceFiles(
	cacheName: string,
	urls: readonly string[],
	onProgress: Progress
): Promise<Uint8Array[]> {
	const cache = await openCache(cacheName);
	const files = await Promise.all(urls.map(async (url) => {
		const kept = await cache?.match(url);
		if (kept) return { url, response: kept, stored: true };
		const response = await fetch(url);
		if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
		return { url, response, stored: false };
	}));
	// Compressed files arrive without a length, so the bar counts only the files that state one.
	const sizes = files.map((file) => (file.stored ? 0 : Number(file.response.headers.get('content-length')) || 0));
	const total = sizes.reduce((sum, size) => sum + size, 0);
	let received = 0;
	return Promise.all(files.map(async ({ url, response, stored }, index) => {
		if (stored) return new Uint8Array(await response.arrayBuffer());
		const counted = response.body!.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				if (sizes[index]) received += chunk.length;
				onProgress(Math.min(received, total), total);
				controller.enqueue(chunk);
			}
		}));
		const bytes = new Uint8Array(await new Response(counted).arrayBuffer());
		// A full disk costs the next visit a re-download, not this one its voice.
		await cache?.put(url, new Response(bytes)).catch(() => {});
		return bytes;
	}));
}
