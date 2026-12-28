import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { ONNX_RUNTIME_FILES, ONNX_RUNTIME_GPU_FILES } from '$lib/assist/onnx-runtime';
import { curiousChatConfig } from '$lib/server/curious-chat-config';
import { indexMonths, latestDate, loadDay } from '$lib/server/payload';
import type { PageServerLoad } from './$types';

export const prerender = true;

/** The newest day's leading stories, by title and source, for the start screen to offer. */
function leadingStories(count: number) {
	const date = count > 0 ? latestDate() : null;
	const day = date ? loadDay(date) : null;
	if (!day) return null;
	const items = new Map(day.items.map((item) => [item.item_id, item]));
	const stories = (day.leads ?? []).flatMap((lead) => {
		const item = items.get(lead.item_id);
		return item ? [{ title: item.title, source_name: item.source_name }] : [];
	});
	return stories.length > 0 ? { date: day.date, stories: stories.slice(0, count) } : null;
}

export const load: PageServerLoad = () => {
	const settings = curiousChatConfig();
	if (!settings.enabled) error(404, 'Not found');
	const fromFrontend = createRequire(join(process.cwd(), 'package.json'));
	const fromLibrary = createRequire(fromFrontend.resolve('@huggingface/transformers'));
	const megabytes = (files: Record<string, string>) => Math.round(Object.values(files)
		.reduce((sum, name) => sum + statSync(fromLibrary.resolve(`onnxruntime-web/${name}`)).size, 0) / 1e6);
	return {
		settings,
		leads: leadingStories(settings.lead_stories),
		months: indexMonths(undefined, -1),
		// The model runtime this site serves beside each download, by the device that runs it.
		runtimeMb: { webgpu: megabytes(ONNX_RUNTIME_GPU_FILES), wasm: megabytes(ONNX_RUNTIME_FILES) }
	};
};
