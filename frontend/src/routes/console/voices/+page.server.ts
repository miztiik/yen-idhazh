/** Supply chart settings; the browser reads published voices. */
import { chartConfig } from '$lib/server/config';

export const prerender = true;
export function load() { return { chart: chartConfig() }; }
