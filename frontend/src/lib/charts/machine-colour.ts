/** How a chart names and colours a machine the record never named. */

import { RESERVED_GREY } from './d3/ordered-colour';

/** The key the shards that recorded no machine are grouped under.
 *
 * The same sentinel `backend/idhazh/contracts/machine_panels.py` declares. A key
 * rather than an empty string, so the group sorts and keys a DOM node like any
 * other and nothing has to carry a special case for it.
 */
export const UNRECORDED_KEY = 'unrecorded';

/** What that group is called on screen. Never the name of a column or a switch. */
export const UNRECORDED_NAME = 'Machine not recorded';

/** The grey of the chart ramp, kept for that group and given to nothing else.
 *
 * An absence is not a machine and must not take a machine's hue.
 */
export const UNRECORDED_STOP = RESERVED_GREY;
