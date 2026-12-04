/** Shared labels for operator confidence. */

import type { ConfidenceBand } from './payload/types';

export interface BandCopy {
	label: string;
}

export const BANDS: Record<ConfidenceBand, BandCopy> = {
	high: { label: 'Matches the source' },
	medium: { label: 'Mostly matches the source' },
	low: { label: 'May not match the source' }
};
