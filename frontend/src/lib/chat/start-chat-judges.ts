/** Which fresh worker holds the reranker and verifier, and how does the page ask it? */
import { base } from '$app/paths';
import type { ChatPageSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { HelperModel, Judges } from '../../../../packages/curious-chat/src/load-helper-models';
import {
	planThreads,
	startOnThreads,
	UncaughtWorkerError,
	type ThreadPlan
} from '../../../../packages/curious-chat/src/start-on-threads';
import { makePolicedWorkerUrl } from '../make-policed-worker-url';
import type { JudgeWorkerAnswer, JudgeWorkerRequest } from './chat-judge-worker';
import workerUrl from './chat-judge-worker?worker&url';
import { readThreadBrowser } from './read-thread-browser';

export interface ChatJudges extends Judges {
	threads: number;
	/** True once the worker has ended; another has to be started. */
	readonly closed: boolean;
	close(): void;
}

export function startChatJudges(
	helpers: { reranker: HelperModel; verifier: HelperModel },
	modelHost: string,
	threads: ChatPageSettings['threads'],
	onBytes: (bytes: number) => void,
	leaving: AbortSignal
): Promise<ChatJudges> {
	const browser = readThreadBrowser();
	return startOnThreads(planThreads(threads, 'wasm', browser), browser,
		(plan) => openJudges(helpers, modelHost, plan, onBytes, leaving));
}

/** A request that fails ends the worker: ONNX Runtime does not recover in the same realm. */
async function openJudges(
	{ reranker, verifier }: { reranker: HelperModel; verifier: HelperModel },
	modelHost: string,
	plan: ThreadPlan,
	onBytes: (bytes: number) => void,
	leaving: AbortSignal
): Promise<ChatJudges> {
	leaving.throwIfAborted();
	const bootstrap = makePolicedWorkerUrl(workerUrl);
	const worker = new Worker(bootstrap, { type: 'module' });
	let waiting: { resolve: (answer: JudgeWorkerAnswer) => void; reject: (error: Error) => void } | null = null;
	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		worker.onmessage = worker.onerror = null;
		worker.terminate();
		URL.revokeObjectURL(bootstrap);
		waiting?.reject(new Error('the helper models were closed'));
	};
	leaving.addEventListener('abort', close, { once: true });
	worker.onmessage = ({ data }: MessageEvent<JudgeWorkerAnswer>) => {
		if (data.type === 'progress') onBytes(data.bytes);
		else if (data.type === 'failed') waiting?.reject(new Error(data.reason));
		else waiting?.resolve(data);
	};
	worker.onerror = (event) => waiting?.reject(new UncaughtWorkerError(event.message || 'the helper worker stopped'));

	async function ask<T extends JudgeWorkerAnswer['type']>(
		request: JudgeWorkerRequest, expected: T
	): Promise<Extract<JudgeWorkerAnswer, { type: T }>> {
		if (closed) throw new Error('the helper models were closed');
		try {
			const answer = await new Promise<JudgeWorkerAnswer>((resolve, reject) => {
				waiting = { resolve, reject };
				worker.postMessage(request);
			});
			if (answer.type !== expected) throw new Error(`the helper worker answered ${answer.type}`);
			return answer as Extract<JudgeWorkerAnswer, { type: T }>;
		} catch (error) {
			close();
			throw error;
		}
	}

	const siteUrl = new URL(`${base}/`, location.href).href;
	await ask({ type: 'load', reranker, verifier, modelHost, siteUrl, threads: plan }, 'loaded');
	return {
		models: { reranker: reranker.repo, verifier: verifier.repo },
		threads: plan.count,
		relevance: async (query, passages) =>
			(await ask({ type: 'relevance', query, passages: [...passages] }, 'relevance')).scores,
		entailment: async (pairs) => (await ask(
			{ type: 'entailment', pairs: pairs.map(([premise, hypothesis]) => [premise, hypothesis]) }, 'entailment'
		)).results,
		get closed() {
			return closed;
		},
		close
	};
}
