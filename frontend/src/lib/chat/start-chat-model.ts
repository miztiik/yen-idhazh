/** Which fresh worker holds one ladder step's model, and how does the page talk to it? */
import { base } from '$app/paths';
import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { ChatMessage, ChatReply } from '../../../../packages/curious-chat/src/load-chat-model';
import type { AnswerModel } from '../../../../packages/curious-chat/src/run-chat-turn';
import type { ChatWorkerAnswer, ChatWorkerRequest } from './chat-model-worker';
import workerUrl from './chat-model-worker?worker&url';
import { loadMarked } from './mark-model-loads';

/** A step's model in its worker, which `runChatTurn` writes with. The page asks one thing at a time. */
export interface ChatModelWorker extends AnswerModel {
	revision: string | null;
	countTokens(messages: ChatMessage[]): Promise<number>;
	close(): void;
}

/**
 * A failed load leaves ONNX Runtime unable to try another device in the same realm, so each step
 * gets a worker of its own and a failed one is ended. Aborting `leaving` ends it too, so a page the
 * reader left does not go on downloading.
 */
export function startChatModel(
	step: LadderStep, modelHost: string, onBytes: (bytes: number) => void, leaving: AbortSignal
): Promise<ChatModelWorker> {
	return loadMarked(step, () => openWorker(step, modelHost, onBytes, leaving));
}

async function openWorker(
	step: LadderStep, modelHost: string, onBytes: (bytes: number) => void, leaving: AbortSignal
): Promise<ChatModelWorker> {
	// A worker made from a `blob:` URL keeps this page's Content-Security-Policy, so `connect-src`
	// still bounds what it can reach. One made from the script's own URL would take no policy at all,
	// because GitHub Pages sends none with the script.
	const script = JSON.stringify(absolute(workerUrl));
	const bootstrap = URL.createObjectURL(new Blob([`import ${script};`], { type: 'text/javascript' }));
	let worker: Worker | null = null;
	let onText: (text: string) => void = () => {};
	let waiting: { resolve: (answer: ChatWorkerAnswer) => void; reject: (error: Error) => void } | null = null;
	const ask = (request: ChatWorkerRequest) =>
		new Promise<ChatWorkerAnswer>((resolve, reject) => {
			waiting = { resolve, reject };
			worker!.postMessage(request);
		});
	const endWorker = () => {
		if (!worker) return;
		// A message already on its way from an ended worker must not answer the next request.
		worker.onmessage = worker.onerror = null;
		worker.terminate();
		worker = null;
	};
	const close = () => {
		endWorker();
		URL.revokeObjectURL(bootstrap);
	};
	const leave = () => {
		close();
		waiting?.reject(new Error('the page was left'));
	};
	leaving.addEventListener('abort', leave, { once: true });

	async function load(): Promise<{ revision: string | null }> {
		leaving.throwIfAborted();
		worker = new Worker(bootstrap, { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<ChatWorkerAnswer>) => {
			if (data.type === 'progress') onBytes(data.bytes);
			else if (data.type === 'text') onText(data.text);
			else if (data.type === 'failed') waiting?.reject(new Error(data.reason));
			else waiting?.resolve(data);
		};
		worker.onerror = (event) => waiting?.reject(new Error(event.message || 'the model worker stopped'));
		try {
			const siteUrl = new URL(`${base}/`, location.href).href;
			const answer = await ask({ type: 'load', step, modelHost, siteUrl });
			return { revision: answer.type === 'loaded' ? answer.revision : null };
		} catch (error) {
			endWorker();
			throw error;
		}
	}

	let revision: string | null;
	try {
		({ revision } = await load());
	} catch (error) {
		close();
		throw error;
	}
	// Stopping a CPU step ends its worker, so the next request loads the step again, from the cache.
	const ready = async () => {
		leaving.throwIfAborted();
		if (!worker) await loadMarked(step, load);
	};

	return {
		revision,
		maxOutputTokens: step.max_output_tokens,
		async countTokens(messages) {
			await ready();
			const answer = await ask({ type: 'count', messages });
			if (answer.type !== 'counted') throw new Error(`the model worker answered ${answer.type}`);
			return answer.tokens;
		},
		async reply(messages, { maxNewTokens, onText: onReplyText, signal }) {
			await ready();
			if (signal?.aborted) return stoppedReply('');
			let written = '';
			onText = (text) => {
				written = text;
				onReplyText?.(text);
			};
			const stop = () => {
				if (step.device === 'webgpu') {
					worker?.postMessage({ type: 'stop' } satisfies ChatWorkerRequest);
					return;
				}
				// The CPU engine writes without reading messages, so only ending its worker stops it.
				endWorker();
				waiting?.resolve({ type: 'replied', reply: stoppedReply(written) });
			};
			signal?.addEventListener('abort', stop, { once: true });
			try {
				const answer = await ask({ type: 'reply', messages, maxNewTokens });
				if (answer.type !== 'replied') throw new Error(`the model worker answered ${answer.type}`);
				return answer.reply;
			} finally {
				signal?.removeEventListener('abort', stop);
			}
		},
		close
	};
}

/** The reply of a stop that ended its worker, or came first: no prompt or timings are known. */
function stoppedReply(answer: string): ChatReply {
	return {
		prompt: '',
		answer,
		timings: { first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null }
	};
}

const absolute = (url: string) => new URL(url, location.href).href;