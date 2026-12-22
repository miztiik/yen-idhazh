/** Which reply does the route give one publish command: a refusal by its code, or the landing the append came to? */
import { ControlAdmissionRefusal } from "./declare-control-admission-refusal";
import { createCheckRefusal, createConfigRefusal, createGardenerRefusal } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { PublishGardenerFingerprintsRequestSchema, PublishGardenerFingerprintsResultSchema } from "./declare-publish-gardener-fingerprints";
import { publishControlEvidence } from "./publish-control-evidence";

export const publishGardenerFingerprintsRoute: GardenerRouteImplementation = {
  request: PublishGardenerFingerprintsRequestSchema,
  result: PublishGardenerFingerprintsResultSchema,
  // An append reads, measures and lands, and a landing that is rejected waits to try again, all without a byte to send, so its connection is held open.
  longRunning: true,
  async answer(body, { root, startup, signal, holdOpen }) {
    // The role gate already keeps every other role from this route; the startup is narrowed here so the route never reads a field another role's startup lacks.
    if (startup.role !== "publish-fingerprints") throw new TypeError("The publish route is served to the publish role only");
    const request = PublishGardenerFingerprintsRequestSchema.safeParse(body);
    if (!request.success) return createGardenerRefusal("INPUT");
    // A command the route turns away as INPUT has nothing to hold open for; every other one runs the append, whichever way it ends.
    holdOpen();
    try {
      return await publishControlEvidence({ root, startup, signal, request: request.data });
    } catch (error) {
      // The refusal names the file and the closed rule the reader found, or the check and the runner, and nothing else it read.
      if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
      if (error instanceof ControlAdmissionRefusal) return createCheckRefusal({ id: error.id, job: error.job });
      if (signal.aborted) return createGardenerRefusal("CANCELLED");
      throw error;
    }
  },
};
