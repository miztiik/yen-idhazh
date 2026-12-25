/** Keep the last complete readings while one panel revalidates its selected edition. */
import { loadDay } from '$lib/assist/day';
import type { ClassificationLiveData } from './classification-series';
import { projectClassificationDay } from './project-classification-day';

export function createClassificationRefresh(seed: () => ClassificationLiveData) {
	let refreshed = $state.raw<ClassificationLiveData | null>(null);
	let pending = $state(false);
	let status = $state('');

	return {
		get data() { return refreshed ?? seed(); },
		get pending() { return pending; },
		get status() { return status; },
		async refresh(date: string | null) {
			if (pending || date === null) return;
			const current = refreshed ?? seed();
			if (!current.days.some((day) => day.date === date)) return;
			pending = true;
			status = '';
			try {
				const day = await loadDay(date, fetch, true);
				if (day === null || day.date !== date) {
					status = 'Could not refresh the selected day. The previous readings are still shown.';
					return;
				}
				const next = projectClassificationDay(day);
				refreshed = { ...current, days: current.days.map((reading) => reading.date === date ? next : reading) };
				status = `Rechecked ${next.day.label} UTC.`;
			} catch (error) {
				console.warn('[voices] Published editions could not be refreshed for this panel.', error);
				status = 'Could not refresh the selected day. The previous readings are still shown.';
			} finally {
				pending = false;
			}
		}
	};
}
