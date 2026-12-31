/** Does the chat runtime leave WebGPU adapter selection to the browser, and fall back to one thread? */
import { expect, test } from '@playwright/test';
import { env } from '@huggingface/transformers';
import { setChatRuntime } from '../src/lib/chat/set-chat-runtime';
import { planThreads, startOnThreads, UncaughtWorkerError } from '../src/lib/chat/start-on-threads';

test('the chat runtime removes the ignored high-performance preference without loading a model', async () => {
	const onnx = env.backends.onnx;
	const webgpu = onnx.webgpu;
	const wasm = onnx.wasm;
	if (!webgpu || !wasm) throw new Error('The browser ONNX runtime is unavailable.');
	const previous = {
		allowLocalModels: env.allowLocalModels,
		allowRemoteModels: env.allowRemoteModels,
		remoteHost: env.remoteHost,
		useWasmCache: env.useWasmCache,
		fetch: env.fetch,
		powerPreference: webgpu.powerPreference,
		wasmPaths: wasm.wasmPaths,
		numThreads: wasm.numThreads
	};

	try {
		webgpu.powerPreference = 'high-performance';
		await setChatRuntime(
			env,
			{ modelHost: 'https://models.example.test', siteUrl: 'https://site.example.test/' },
			null,
			{ count: 1, startTimeoutMs: 0 },
			() => {}
		);
		expect(webgpu.powerPreference).toBeUndefined();
	} finally {
		env.allowLocalModels = previous.allowLocalModels;
		env.allowRemoteModels = previous.allowRemoteModels;
		env.remoteHost = previous.remoteHost;
		env.useWasmCache = previous.useWasmCache;
		env.fetch = previous.fetch;
		webgpu.powerPreference = previous.powerPreference;
		wasm.wasmPaths = previous.wasmPaths;
		wasm.numThreads = previous.numThreads;
	}
});

test('threads that do not start give way to one, which this browser then keeps to', async () => {
	const kept = new Map<string, string>();
	const page = {
		crossOriginIsolated: true,
		localStorage: {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => kept.set(key, value)
		}
	};
	const previous = Object.fromEntries(
		Object.keys(page).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
	for (const [name, value] of Object.entries(page)) Object.defineProperty(globalThis, name, { configurable: true, value });
	try {
		const plan = { count: 4, startTimeoutMs: 1 };
		await expect(startOnThreads(plan, async () => Promise.reject(new Error('the model was closed'))))
			.rejects.toThrow('closed');
		expect(kept.size, 'another failure was remembered as the threads').toBe(0);
		const failures = [
			new Error('no available backend found. ERR: [wasm] initializing failed due to timeout'),
			new UncaughtWorkerError('Uncaught [object Event]')
		];
		for (const failure of failures) {
			kept.clear();
			const tried: number[] = [];
			const held = await startOnThreads(plan, async ({ count }) => {
				tried.push(count);
				if (count > 1) throw failure;
				return count;
			});
			expect([held, tried]).toEqual([1, [4, 1]]);
			expect(planThreads({ max: 4, start_timeout_ms: 1 }, 'wasm').count).toBe(1);
		}
	} finally {
		for (const [name, descriptor] of Object.entries(previous)) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else Reflect.deleteProperty(globalThis, name);
		}
	}
});
