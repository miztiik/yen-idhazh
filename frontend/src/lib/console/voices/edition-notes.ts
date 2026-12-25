/** Which published editions do the window's counts come from? */
import { windowFromDates } from '../../charts/viewport';
import { datedSourceNotes, type SourceNote } from '../source-notes';
import type { ClassificationLiveData } from './classification-series';

/** The source line beside the window control: the editions inside the window, so a day with none shows as a gap. */
export function editionNotes(data: ClassificationLiveData, windowDays: number): SourceNote[] {
	const dates = data.days.map(({ date }) => date);
	return datedSourceNotes('build', 'Published editions', dates, windowFromDates(dates, windowDays) ?? undefined);
}
