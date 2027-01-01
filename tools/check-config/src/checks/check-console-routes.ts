/** Which console route files does the site's own build and logic tests hold to their contract? */
import type { ConfigCheck } from "../declare-config-check";

// frontend/src/lib/console/route-console.ts declares their shape, and no producer may import frontend code.
const ROUTES = ["data-explorer", "judgement", "machine", "model", "operations", "pipelines", "thinkle", "voices"]
  .map((route) => `console/${route}.json`);

export const consoleRouteCheck: ConfigCheck = {
  name: "console routes",
  files: () => ROUTES,
  async run(tree) {
    for (const file of ROUTES) await tree.json(file);
  },
};
