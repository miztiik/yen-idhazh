/** The selected-day ranges follow the Judge's selected digest. */
import type { RouteExpect } from './index';

export const EXPECT: RouteExpect | null = {
	windowed: ['judge-coverage', 'pair-score-drift', 'judge-canaries'],
	dailyTable: false
};
