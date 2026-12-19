/** Which published settings label the extraction cap and known feeds? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	extractCapTokensFromAppConfig,
	parseSourceFeedNames
} from '../../../../packages/common-contracts/src/schemas/summary-input-settings.schema.ts';
import { wordsAtTokenCap } from '../../../../packages/common-contracts/src/words-at-token-cap.ts';
import { REPO_ROOT } from './payload';

interface SummaryInputSettings {
	capWords: number;
	capTokens: number;
	feedNames: Record<string, string>;
}

let held: SummaryInputSettings | undefined;

export function summaryInputSettings(): SummaryInputSettings {
	if (held !== undefined) return held;
	const appConfig = JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'idhazh.json'), 'utf8')) as unknown;
	const sources = JSON.parse(readFileSync(join(REPO_ROOT, 'config', 'sources.json'), 'utf8')) as unknown;
	const capTokens = extractCapTokensFromAppConfig(appConfig);
	held = {
		capWords: wordsAtTokenCap(capTokens),
		capTokens,
		feedNames: parseSourceFeedNames(sources)
	};
	return held;
}
