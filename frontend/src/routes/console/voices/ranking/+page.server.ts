/** Label the browser's curation evidence from the validated source list. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deriveUrlKey, FeedIngestConfigSchema, maximumSelectionScore } from '@idhazh/common-contracts';
import { SourcesCatalogSchema } from '@idhazh/common-contracts/config-files/sources-catalog';
import { chartConfig } from '$lib/server/config';
import { REPO_ROOT } from '$lib/server/payload';

export const prerender = true;

export function load() {
	const catalog = SourcesCatalogSchema.parse(JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'sources.json'), 'utf8')));
	const planner = FeedIngestConfigSchema.parse(JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'feed-ingest-plan.json'), 'utf8')));
	return {
		chart: chartConfig(),
		scoreCeiling: maximumSelectionScore(planner),
		minimumScore: planner.curate_articles.min_selection_score,
		feeds: catalog.feeds.filter((feed) => feed.status === 'active').map(({ id, title, publisher_id, weight, url }) => ({
			id, title, publisher_id, weight, endpoint_key: deriveUrlKey(url)
		})),
		names: Object.fromEntries([...catalog.feeds, ...catalog.retired].map(({ id, title }) => [id, title])),
		publishers: Object.fromEntries(catalog.publishers.map(({ id, display_name }) => [id, display_name]))
	};
}
