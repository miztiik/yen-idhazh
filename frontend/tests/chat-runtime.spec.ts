/** Does chat runtime leave WebGPU adapter selection to the browser? */
import { expect, test } from '@playwright/test';
import { env } from '@huggingface/transformers';
import { setChatRuntime } from '../src/lib/chat/set-chat-runtime';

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
