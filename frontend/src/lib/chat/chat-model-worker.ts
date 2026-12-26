/** How does a worker hold one chat model, and answer with it? */
import gpuRuntimeMjs from '#onnx-gpu-mjs?url';
import gpuRuntimeWasm from '#onnx-gpu-wasm?url';
import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import {
	loadChatModel,
	type ChatMessage,
	type ChatReply,
	type LoadedChatModel,
	type ModelRuntimeEnv
} from '../../../../packages/curious-chat/src/load-chat-model';
import { ONNX_RUNTIME_DIRECTORY, ONNX_RUNTIME_FILES } from '../assist/onnx-runtime';

export type ChatWorkerRequest =
	| { type: 'load'; step: LadderStep; modelHost: string; siteUrl: string }
	| { type: 'count'; messages: ChatMessage[] }
	| { type: 'reply'; messages: ChatMessage[]; maxNewTokens: number }
	/** Ends the reply being written; its `replied` carries the words written until then. */
	| { type: 'stop' };

/** One request but `stop` is in flight at a time; `progress` and `text` come before its answer. */
export type ChatWorkerAnswer =
	| { type: 'progress'; bytes: number }
	| { type: 'loaded'; revision: string | null }
	| { type: 'counted'; tokens: number }
	| { type: 'text'; text: string }
	| { type: 'replied'; reply: ChatReply }
	| { type: 'failed'; reason: string };

interface WorkerScope {
	postMessage(answer: ChatWorkerAnswer): void;
	onmessage: ((event: MessageEvent<ChatWorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;
let model: LoadedChatModel | null = null;
let stopping = new AbortController();

scope.onmessage = async ({ data }) => {
	if (data.type === 'stop') {
		stopping.abort();
		return;
	}
	try {
		if (data.type === 'load') {
			model = await loadChatModel(data.step, (env) => prepare(env, data));
			scope.postMessage({ type: 'loaded', revision: model.revision });
			return;
		}
		if (!model) throw new Error('no model is loaded');
		if (data.type === 'count') {
			scope.postMessage({ type: 'counted', tokens: model.countTokens(data.messages) });
			return;
		}
		// Made before the first await, so a `stop` sent after this request reaches it.
		stopping = new AbortController();
		const reply = await model.reply(data.messages, {
			maxNewTokens: data.maxNewTokens,
			onText: (text) => scope.postMessage({ type: 'text', text }),
			signal: stopping.signal
		});
		scope.postMessage({ type: 'replied', reply });
	} catch (error) {
		// ONNX Runtime can throw a bare number out of its WebAssembly.
		scope.postMessage({ type: 'failed', reason: error instanceof Error ? error.message : String(error) });
	}
};

function prepare(env: ModelRuntimeEnv, { step, modelHost, siteUrl }: Extract<ChatWorkerRequest, { type: 'load' }>) {
	env.allowLocalModels = false;
	env.allowRemoteModels = true;
	env.remoteHost = `${modelHost}/`;
	// Left on, the library imports the runtime from a `blob:` URL, which `script-src` refuses.
	env.useWasmCache = false;
	const wasm = env.backends.onnx.wasm;
	if (wasm) {
		// This worker was started from a `blob:` URL, so every address is made absolute against the site.
		const file = (path: string) => new URL(path, siteUrl).href;
		// A CPU model takes the plain build the archive search takes; a GPU one, the build with WebGPU.
		wasm.wasmPaths = step.device === 'webgpu'
			? { mjs: file(gpuRuntimeMjs), wasm: file(gpuRuntimeWasm) }
			: {
					mjs: file(`${ONNX_RUNTIME_DIRECTORY}/${ONNX_RUNTIME_FILES.mjs}`),
					wasm: file(`${ONNX_RUNTIME_DIRECTORY}/${ONNX_RUNTIME_FILES.wasm}`)
				};
		// Threads need cross-origin isolation, which GitHub Pages headers cannot give.
		wasm.numThreads = 1;
	}
	env.fetch = countBytes(env.fetch, `${modelHost}/`);
}

/** Counted here rather than by `progress_callback`, which makes the library request every file twice. */
function countBytes(fetchFile: ModelRuntimeEnv['fetch'], host: string): ModelRuntimeEnv['fetch'] {
	let bytes = 0;
	let reported = 0;
	const report = (force: boolean) => {
		if (!force && performance.now() - reported < 250) return;
		reported = performance.now();
		scope.postMessage({ type: 'progress', bytes });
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
