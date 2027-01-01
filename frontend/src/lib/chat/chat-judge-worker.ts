/** How does a worker hold the reranker and the verifier, and score with them? */
import {
	loadJudges,
	type Entailment,
	type HelperModel,
	type Judges
} from '../../../../packages/curious-chat/src/load-helper-models';
import { setChatRuntime, type RuntimeSite } from './set-chat-runtime';
import type { ThreadPlan } from '../../../../packages/curious-chat/src/start-on-threads';

export type JudgeWorkerRequest =
	| ({ type: 'load'; reranker: HelperModel; verifier: HelperModel; threads: ThreadPlan } & RuntimeSite)
	| { type: 'relevance'; query: string; passages: string[] }
	| { type: 'entailment'; pairs: [string, string][] };

/** One request is in flight at a time; `progress` comes before the answer to `load`. */
export type JudgeWorkerAnswer =
	| { type: 'progress'; bytes: number }
	| { type: 'loaded' }
	| { type: 'relevance'; scores: number[] }
	| { type: 'entailment'; results: Entailment[] }
	| { type: 'failed'; reason: string };

interface WorkerScope {
	postMessage(answer: JudgeWorkerAnswer): void;
	onmessage: ((event: MessageEvent<JudgeWorkerRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;
let judges: Judges | null = null;

scope.onmessage = async ({ data }) => {
	try {
		if (data.type === 'load') {
			judges = await loadJudges(data, 'wasm', (env) =>
				setChatRuntime(env, data, null, data.threads, (bytes) => scope.postMessage({ type: 'progress', bytes })));
			scope.postMessage({ type: 'loaded' });
			return;
		}
		if (!judges) throw new Error('the helper models are not loaded');
		if (data.type === 'relevance') {
			scope.postMessage({ type: 'relevance', scores: await judges.relevance(data.query, data.passages) });
			return;
		}
		scope.postMessage({ type: 'entailment', results: await judges.entailment(data.pairs) });
	} catch (error) {
		scope.postMessage({ type: 'failed', reason: error instanceof Error ? error.message : String(error) });
	}
};
