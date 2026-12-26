/** Voices declares its windowed native surfaces; newest-day choice is explicitly exempt. */
import type { RouteExpect } from './index';

export const EXPECT: RouteExpect | null = {
	windowed: ['top-voices', 'feed-health', 'feeds-failed', 'fetch-time'],
	dailyTable: false
};
