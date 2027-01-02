/** Which fresh worker holds one ladder step's model, and how does the page talk to it? */
import { base } from '$app/paths';
import type { ChatPageSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import { NO_TIMINGS } from '../../../../packages/curious-chat/src/declare-turn-trace';
import type { ChatMessage, ChatReply } from '../../../../packages/curious-chat/src/load-chat-model';
import type { AnswerModel } from '../../../../packages/curious-chat/src/run-chat-turn';
import {
	planThreads,
	startOnThreads,
	UncaughtWorkerError,
	type ThreadPlan
} from '../../../../packages/curious-chat/src/start-on-threads';
import type { ChatWorkerAnswer, ChatWorkerRequest } from './chat-model-worker';
import workerUrl from './chat-model-worker?worker&url';
import { makePolicedWorkerUrl } from '../make-policed-worker-url';
import { answerMarked, loadMarked } from './mark-model-loads';
import { ModelRunError } from './model-run-error';
import { readThreadBrowser } from './read-thread-browser';

/** A step's model in its worker, which `runChatTurn` writes with. The page asks one thing at a time. */
export interface ChatModelWorker extends AnswerModel {
	revision: string | null;
	/** The processor threads its runtime started. */
	readonly threads: number;
	countTokens(messages: ChatMessage[]): Promise<number>;
	close(): void;
}

/**
 * A failed load leaves ONNX Runtime unable to try another device in the same realm, so each step
 * gets a worker of its own and a failed one is ended. Aborting `leaving` ends it too, so a page the
 * reader left does not go on downloading.
 */
export function startChatModel(
	step: LadderStep, modelHost: string, threads: ChatPageSettings['threads'],
	onBytes: (bytes: number) => void, leaving: AbortSignal
): Promise<ChatModelWorker> {
	return loadMarked(step, () => openWorker(step, modelHost, threads, onBytes, leaving));
}

async function openWorker(
	step: LadderStep, modelHost: string, threads: ChatPageSettings['threads'],
	onBytes: (bytes: number) => void, leaving: AbortSignal
): Promise<ChatModelWorker> {
	// `connect-src` still bounds what the worker can reach.
	const bootstrap = makePolicedWorkerUrl(workerUrl);
	let worker: Worker | null = null;
	let onText: (text: string, reasoning: string | null) => void = () => {};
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
	// A closed model answers nothing more, and a request still waiting on it fails.
	let closed = false;
	const close = () => {
		closed = true;
		endWorker();
		URL.revokeObjectURL(bootstrap);
		waiting?.reject(new Error('the model was closed'));
	};
	leaving.addEventListener('abort', close, { once: true });

	async function load(plan: ThreadPlan): Promise<{ revision: string | null }> {
		leaving.throwIfAborted();
		worker = new Worker(bootstrap, { type: 'module' });
		worker.onmessage = ({ data }: MessageEvent<ChatWorkerAnswer>) => {
			if (data.type === 'progress') onBytes(data.bytes);
			else if (data.type === 'text') onText(data.text, data.reasoning);
			else if (data.type === 'failed') waiting?.reject(new Error(data.reason));
			else waiting?.resolve(data);
		};
		worker.onerror = (event) =>
			waiting?.reject(new UncaughtWorkerError(event.message || 'the model worker stopped'));
		try {
			const siteUrl = new URL(`${base}/`, location.href).href;
			const answer = await ask({ type: 'load', step, modelHost, siteUrl, threads: plan });
			return { revision: answer.type === 'loaded' ? answer.revision : null };
		} catch (error) {
			endWorker();
			throw error;
		}
	}

	const browser = readThreadBrowser();
	// The plan that last started, so a reload starts what worked.
	let started = planThreads(threads, step.device, browser);
	const start = () => startOnThreads(started, browser, async (plan) => {
		const loaded = await load(plan);
		started = plan;
		return loaded;
	});
	let revision: string | null;
	try {
		({ revision } = await start());
	} catch (error) {
		close();
		throw error;
	}
	// Stopping a CPU step ends its worker, so the next request loads the step again, from the cache.
	const ready = async () => {
		leaving.throwIfAborted();
		if (closed) throw new Error('the model was closed');
		if (!worker) await loadMarked(step, start);
	};

	// A failed request ends the worker, as ONNX Runtime does not recover in the same realm; the next one loads
	// the step again.
	async function run<T>(work: () => Promise<T>): Promise<T> {
		try {
			await ready();
			return await answerMarked(step, work);
		} catch (error) {
			if (closed) throw error;
			endWorker();
			throw new ModelRunError(error);
		}
	}

	return {
		revision,
		get threads() {
			return started.count;
		},
		reasoningTokens: step.reasoning?.tokens ?? 0,
		countTokens: (messages) => run(async () => {
			const answer = await ask({ type: 'count', messages });
			if (answer.type !== 'counted') throw new Error(`the model worker answered ${answer.type}`);
			return answer.tokens;
		}),
		reply: (messages, { maxNewTokens, think = false, prefill = '', onText: onReplyText, signal }) => run(async () => {
			if (signal?.aborted) return stoppedReply('', null);
			let written = '';
			let thought: string | null = null;
			onText = (text, reasoning) => {
				written = text;
				thought = reasoning;
				onReplyText?.(text, reasoning);
			};
			const stop = () => {
				if (step.device === 'webgpu') {
					worker?.postMessage({ type: 'stop' } satisfies ChatWorkerRequest);
					return;
				}
				// The CPU engine writes without reading messages, so only ending its worker stops it.
				endWorker();
				waiting?.resolve({ type: 'replied', reply: stoppedReply(written, thought) });
			};
			signal?.addEventListener('abort', stop, { once: true });
			try {
				const answer = await ask({ type: 'reply', messages, maxNewTokens, think, prefill });
				if (answer.type !== 'replied') throw new Error(`the model worker answered ${answer.type}`);
				return answer.reply;
			} finally {
				signal?.removeEventListener('abort', stop);
			}
		}),
		close
	};
}

/** The reply of a stop that ended its worker, or came first: no prompt or timings are known. */
function stoppedReply(answer: string, reasoning: string | null): ChatReply {
	return { prompt: '', answer, reasoning, timings: NO_TIMINGS };
}