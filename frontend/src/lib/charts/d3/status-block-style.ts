/** Define the shared paint roles for Operations status blocks and their swatches. */

import type { ReadoutInputSeries } from '../readout';
import type { StatusBlockItem } from './statusBlocks';

export type StatusBlockStyle = Pick<StatusBlockItem, 'fill' | 'pattern'>;

export const statusBlockStyle = {
	written: { fill: 'var(--operation-written)', pattern: 'solid' },
	neutral: { fill: 'var(--chart-axis)', pattern: 'outline' },
	deferred: { fill: 'var(--operation-deferred)', pattern: 'stripe-vertical' },
	failed: { fill: 'var(--operation-failed)', pattern: 'stripe-diagonal' }
} as const satisfies Record<string, StatusBlockStyle>;

export function statusBlockReadoutSwatch({ fill, pattern }: StatusBlockStyle): Pick<ReadoutInputSeries, 'swatch' | 'swatchStyle'> {
	return pattern === 'outline' ? { swatch: fill, swatchStyle: 'outline' } : { swatch: fill };
}
