import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { ONNX_RUNTIME_FILES, ONNX_RUNTIME_GPU_FILES } from '$lib/assist/onnx-runtime';
import { assistConfig } from '$lib/server/config';
import { curiousChatConfig } from '$lib/server/curious-chat-config';
import { indexMonths } from '$lib/server/payload';
import type { PageServerLoad } from './$types';

export const prerender = true;

export const load: PageServerLoad = () => {
	const settings = curiousChatConfig();
	if (!settings.enabled) error(404, 'Not found');
	const fromFrontend = createRequire(join(process.cwd(), 'package.json'));
	const fromLibrary = createRequire(fromFrontend.resolve('@huggingface/transformers'));
	const megabytes = (files: Record<string, string>) => Math.round(Object.values(files)
		.reduce((sum, name) => sum + statSync(fromLibrary.resolve(`onnxruntime-web/${name}`)).size, 0) / 1e6);
	return {
		settings,
		months: indexMonths(undefined, -1),
		similarityFloor: assistConfig().similarity_floor,
		// The model runtime this site serves beside each download, by the device that runs it.
		runtimeMb: { webgpu: megabytes(ONNX_RUNTIME_GPU_FILES), wasm: megabytes(ONNX_RUNTIME_FILES) }
	};
};
