/** Which build-time chart settings does the Classification page draw with? */
import { chartConfig } from '$lib/server/config';

export const prerender = true;

export function load() {
	return { chart: chartConfig() };
}
