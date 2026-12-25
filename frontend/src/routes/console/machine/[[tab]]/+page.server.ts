/** Only configuration crosses the static page boundary. The browser asks for records. */
import { chartConfig, observabilityConfig } from '$lib/server/config';
import { MACHINE_TABS } from '$lib/console/machine/tabs';

export const prerender = true;

export const entries = () => [{ tab: '' }, ...MACHINE_TABS.map(({ id }) => ({ tab: id }))];

export function load() {
	const observability = observabilityConfig();
	return {
		machineConfig: {
			chart: chartConfig(),
			recording: observability.host_fingerprint
		}
	};
}
