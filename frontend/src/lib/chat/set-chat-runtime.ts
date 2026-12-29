/** How is Transformers.js set up inside a chat worker, so every fetch keeps this site's rules? */
import type { ModelRuntimeEnv } from '../../../../packages/curious-chat/src/load-chat-model';
import { ONNX_RUNTIME_DIRECTORY, ONNX_RUNTIME_FILES } from '../assist/onnx-runtime';

export interface RuntimeSite {
	modelHost: string;
	siteUrl: string;
}

/**
 * Models are read from the model host alone, and the runtime from this site. The worker was started
 * from a `blob:` URL, so every address is made absolute against the site.
 */
export function setChatRuntime(
	env: ModelRuntimeEnv,
	{ modelHost, siteUrl }: RuntimeSite,
	wasmFiles: { mjs: string; wasm: string } | null,
	onBytes: (bytes: number) => void
): void {
	env.allowLocalModels = false;
	env.allowRemoteModels = true;
	env.remoteHost = `${modelHost}/`;
	// Left on, the library imports the runtime from a `blob:` URL, which `script-src` refuses.
	env.useWasmCache = false;
	// Transformers.js prefers a high-performance adapter. Windows ignores that
	// preference and warns for every request, so the probe and runtime use the
	// browser's default adapter instead.
	if (env.backends.onnx.webgpu) delete env.backends.onnx.webgpu.powerPreference;
	const wasm = env.backends.onnx.wasm;
	if (wasm) {
		const file = (path: string) => new URL(path, siteUrl).href;
		// Without files of its own, a model takes the plain build the archive search takes.
		const files = wasmFiles ?? {
			mjs: `${ONNX_RUNTIME_DIRECTORY}/${ONNX_RUNTIME_FILES.mjs}`,
			wasm: `${ONNX_RUNTIME_DIRECTORY}/${ONNX_RUNTIME_FILES.wasm}`
		};
		wasm.wasmPaths = { mjs: file(files.mjs), wasm: file(files.wasm) };
		// Threads need cross-origin isolation, which GitHub Pages headers cannot give.
		wasm.numThreads = 1;
	}
	env.fetch = countBytes(env.fetch, `${modelHost}/`, onBytes);
}

/** Counted here rather than by `progress_callback`, which makes the library request every file twice. */
function countBytes(
	fetchFile: ModelRuntimeEnv['fetch'],
	host: string,
	onBytes: (bytes: number) => void
): ModelRuntimeEnv['fetch'] {
	let bytes = 0;
	let reported = 0;
	const report = (force: boolean) => {
		if (!force && performance.now() - reported < 250) return;
		reported = performance.now();
		onBytes(bytes);
	};
	return async (input, init) => {
		const response: Response = await fetchFile(input, init);
		if (!String(input).startsWith(host) || !response.ok || !response.body) return response;
		const counted = response.body.pipeThrough(
			new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
				transform(chunk, controller) {
					bytes += chunk.byteLength;
					report(false);
					controller.enqueue(chunk);
				},
				flush: () => report(true)
			})
		);
		return new Response(counted, { status: response.status, headers: response.headers });
	};
}
