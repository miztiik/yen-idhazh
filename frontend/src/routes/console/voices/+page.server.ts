/** Supply chart settings and publisher names; the browser reads the published record. */
import { chartConfig, publisherNames } from '$lib/server/config';

export const prerender = true;
export function load() { return { chart: chartConfig(), publishers: publisherNames() }; }
