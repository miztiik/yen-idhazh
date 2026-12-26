/** Which fresh worker holds one ladder step's model, and how does the page talk to it? */
import { base } from '$app/paths';
import type { LadderStep } from '../../../../packages/digest-chat/src/declare-chat-config';
import type { ChatMessage, ChatReply } from '../../../../packages/digest-chat/src/load-chat-model';
import type { ChatWorkerAnswer, ChatWorkerRequest } from './chat-model-worker';
import workerUrl from './chat-model-worker?worker&url';
import { loadMarked } from './mark-model-loads';

export interface ChatModelWorker {
	revision: string | null;
	reply(messages: ChatMessage[], maxNewTokens: number, onText: (text: string) => void): Promise<ChatReply>;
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
	const worker = new Worker(bootstrap, { type: 'module' });
	let onText: (text: string) => void = () => {};
	let waiting: { resolve: (answer: ChatWorkerAnswer) => void; reject: (error: Error) => void } | null = null;
	worker.onmessage = ({ data }: MessageEvent<ChatWorkerAnswer>) => {
		if (data.type === 'progress') onBytes(data.bytes);
		else if (data.type === 'text') onText(data.text);
		else if (data.type === 'failed') waiting?.reject(new Error(data.reason));
		else waiting?.resolve(data);
	};
	worker.onerror = (event) => waiting?.reject(new Error(event.message || 'the model worker stopped'));
	const ask = (request: ChatWorkerRequest) =>
		new Promise<ChatWorkerAnswer>((resolve, reject) => {
			waiting = { resolve, reject };
			worker.postMessage(request);
		});
	const close = () => {
		worker.terminate();
		URL.revokeObjectURL(bootstrap);
	};
	const stop = () => {
		close();
		waiting?.reject(new Error('the page was left'));
	};
	leaving.addEventListener('abort', stop, { once: true });

	let revision: string | null = null;
	try {
		leaving.throwIfAborted();
		const siteUrl = new URL(`${base}/`, location.href).href;
		const answer = await ask({ type: 'load', step, modelHost, siteUrl });
		if (answer.type === 'loaded') revision = answer.revision;
	} catch (error) {
		close();
		throw error;
	}

	return {
		revision,
		async reply(messages, maxNewTokens, onReplyText) {
			onText = onReplyText;
			const answer = await ask({ type: 'reply', messages, maxNewTokens });
			if (answer.type !== 'replied') throw new Error(`the model worker answered ${answer.type}`);
			return answer.reply;
		},
		close
	};
}

const absolute = (url: string) => new URL(url, location.href).href;