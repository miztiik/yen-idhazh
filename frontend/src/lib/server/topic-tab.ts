/** What does the Topics tab know at build time: the metric registry and whether a view is committed? */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	TopicMetricsRegistrySchema, type TopicMetricsRegistry
} from '../../../../packages/common-contracts/src/schemas/config-files/topic-metrics.schema.ts';
import { TOPIC_TREE_VIEW_PATH } from '../../../../packages/common-contracts/src/schemas/topic-tree-view.schema.ts';
import { REPO_ROOT, STATE_ROOT } from './payload';

export interface TopicTabRecord {
	registry: TopicMetricsRegistry;
	viewPublished: boolean;
}

export function topicTabRecord(): TopicTabRecord {
	const registry = JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'topic-metrics.json'), 'utf8'));
	return {
		registry: TopicMetricsRegistrySchema.parse(registry),
		// The contract path starts at the repository; STATE_ROOT is its state folder.
		viewPublished: existsSync(join(STATE_ROOT, ...TOPIC_TREE_VIEW_PATH.split('/').slice(1)))
	};
}
