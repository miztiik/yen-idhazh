/** What of the published digest can the chat read, through the site's loaders and search encoder? */
import { loadDay } from '$lib/assist/day';
import { ENCODER_DIMENSIONS } from '$lib/assist/encoder';
import { loadIndex, loadVectors } from '$lib/assist/index';
import { embedQuery } from '$lib/assist/loader';
import { monthsInRange } from '$lib/assist/month';
import { decodeVectorAt, rank, searchable, type SearchableMonth } from '$lib/assist/search';
import type { DigestReader } from '../../../../packages/curious-chat/src/gather-stories';

export function readPublishedDigest(months: readonly string[], similarityFloor: number): DigestReader {
	return {
		async readWindow(window) {
			const read = await Promise.all(
				monthsInRange([...months], window).map(async (month) => ({
					index: await loadIndex(month),
					vectors: await loadVectors(month)
				}))
			);
			const searched = read.filter(
				(month): month is SearchableMonth =>
					month.index !== null && month.vectors !== null && searchable(month.index, ENCODER_DIMENSIONS)
			);
			const located = new Map(
				searched.flatMap(({ index, vectors }) =>
					index.entries.map((entry) => [`${entry.date}/${entry.item_id}`, { index, vectors, at: entry.vector }] as const)
				)
			);
			return {
				entries: read.flatMap((month) => month.index?.entries ?? []),
				rankByMeaning: async (query) =>
					rank(searched, await embedQuery(query), { minScore: similarityFloor, range: window }),
				vectorOf: ({ date, item_id }) => {
					const found = located.get(`${date}/${item_id}`);
					if (found?.at == null) return null;
					return decodeVectorAt(found.vectors, found.at, found.index.dimensions, found.index.scale);
				}
			};
		},
		readDay: (date) => loadDay(date)
	};
}
