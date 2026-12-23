/** Which checkout holds the code an operator runs, and where is its committed config? */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Three folders above `services/gardener/src/`: the repository's layout, which the config cannot name itself.
export const CODE_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
export const DEFAULT_CONFIG_DIR = join(CODE_ROOT, "config");
