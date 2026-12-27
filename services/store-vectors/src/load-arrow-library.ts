/** Which Apache Arrow build does the store share with LanceDB? */
import type * as Arrow from "apache-arrow";

// LanceDB requires the CommonJS build. An import would load the ESM build, and Arrow objects do not cross builds.
export const arrow = require("apache-arrow") as typeof Arrow;
