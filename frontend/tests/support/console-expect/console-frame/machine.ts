/** The default Hardware entry draws only Runners and has no opening verdict. */
import type { RouteExpect } from './index';
export const EXPECT: RouteExpect = {
	layout: null,
	groups: [
		{
			id: 'runner-placements',
			title: 'Runner placements',
			panels: ['platform-mix', 'serving-throughput']
		}
	],
	verdict: null,
	runSquares: false,
	prerender: true
};
