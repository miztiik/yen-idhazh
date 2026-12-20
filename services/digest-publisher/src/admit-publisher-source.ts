/** How does one command admit its current or retained Work evidence? */
import { admitCurrentPublisherSource } from "./admit-current-publisher-source";
import { admitRetainedPublisherSource } from "./admit-retained-publisher-source";
import { PublishDigestRequestSchema } from "./declare-publisher-contracts";
import type { PublishDigestRequest } from "./declare-publisher-contracts";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";

export async function admitPublisherSource(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  request: PublishDigestRequest;
  limits: Awaited<ReturnType<typeof readDigestIntakeSettings>>;
  control: PublisherBaseControl & { signal: AbortSignal };
}) {
  const request = PublishDigestRequestSchema.parse(input.request);
  if (request.source === "retained") {
    return admitRetainedPublisherSource({
      prepared: input.prepared, request, limits: input.limits.retained, control: input.control,
    });
  }
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("Publisher base deadline exhausted")), checkControl(input.control));
  try {
    const admitted = await admitCurrentPublisherSource({
      prepared: input.prepared, limits: input.limits.work, archiveLimits: input.limits.retained,
      signal: AbortSignal.any([input.control.signal, deadline.signal]),
    });
    checkControl(input.control);
    return { ...admitted, dispose: undefined };
  } catch (error) {
    checkControl(input.control);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
