/** Which unpublished source decisions belong in the built Ranking page? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { sourceHealthView } from '$lib/server/payload';
import { retiring } from '$lib/server/source-retiring';

export const prerender = true;

export function load() {
	const view = sourceHealthView();
	return { sourceView: view, retiring: retiring(view, consoleConfig().source_rows), chart: chartConfig() };
}
