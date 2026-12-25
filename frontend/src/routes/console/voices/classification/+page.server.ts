/** Which published classification counts does the Classification tab draw? */
import { chartConfig, consoleConfig } from '$lib/server/config';
import { classificationLiveData } from '$lib/server/classification-live';
import { shapeClassificationData, type BucketField } from '$lib/console/voices/classification-series';

export const prerender = true;

const DRAWN_FIELDS: readonly BucketField[] = ['categories', 'sentiment', 'sections', 'tags', 'stances'];

export function load() {
	const days = Math.max(...consoleConfig().window_presets);
	return {
		chart: chartConfig(),
		classifications: shapeClassificationData(classificationLiveData(days), DRAWN_FIELDS)
	};
}
