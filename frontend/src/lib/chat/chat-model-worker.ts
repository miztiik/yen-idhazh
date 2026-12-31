/** How does a worker hold one chat model, and answer with it? */
import gpuRuntimeMjs from '#onnx-gpu-mjs?url';
import gpuRuntimeWasm from '#onnx-gpu-wasm?url';
import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import {
	loadChatModel,
	type ChatMessage,
	type ChatReply,
	type LoadedChatModel
} from '../../../../packages/curious-chat/src/load-chat-model';
import { setChatRuntime } from './set-chat-runtime';
import type { ThreadPlan } from '../../../../packages/curious-chat/src/start-on-threads';

export type ChatWorkerRequest =
	| { type: 'load'; step: LadderStep; modelHost: string; siteUrl: string; threads: ThreadPlan }
	| { type: 'count'; messages: ChatMessage[] }
	| { type: 'reply'; messages: ChatMessage[]; maxNewTokens: number; think: boolean; prefill: string }
	/** Ends the reply being written; its `replied` carries the words written until then. */
	| { type: 'stop' };

/** One request but `stop` is in flight at a time; `progress` and `text` come before its answer. */
export type ChatWorkerAnswer =
	| { type: 'progress'; bytes: number }
	| { type: 'loaded'; revision: string | null }
	| { type: 'counted'; tokens: number }
	| { type: 'text'; text: string; reasoning: string | null }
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
			// A CPU model takes the plain build the archive search takes; a GPU one, the build with WebGPU.
			const files = data.step.device === 'webgpu' ? { mjs: gpuRuntimeMjs, wasm: gpuRuntimeWasm } : null;
			model = await loadChatModel(data.step, (env) =>
				setChatRuntime(env, data, files, data.threads, (bytes) => scope.postMessage({ type: 'progress', bytes })));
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
			think: data.think,
			prefill: data.prefill,
			onText: (text, reasoning) => scope.postMessage({ type: 'text', text, reasoning }),
			signal: stopping.signal
		});
		scope.postMessage({ type: 'replied', reply });
	} catch (error) {
		// ONNX Runtime can throw a bare number out of its WebAssembly.
		scope.postMessage({ type: 'failed', reason: error instanceof Error ? error.message : String(error) });
	}
};
