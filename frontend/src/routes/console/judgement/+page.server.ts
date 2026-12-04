import { chartConfig, committedFloor } from '$lib/server/config';

export const prerender = true;

export function load() {
	return { chart: chartConfig(), assemblyFloor: committedFloor() };
}
