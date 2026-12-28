/** Reserve room for the filled pin above the plot, not over its top rule. */
import { MARGIN } from './frame';

export const PIN_CAP_DIAMETER = 13;
export const PIN_CAP_CLEARANCE = 2;
export const CHART_PIN_TOP = { ...MARGIN, top: PIN_CAP_DIAMETER + PIN_CAP_CLEARANCE + 1 };
