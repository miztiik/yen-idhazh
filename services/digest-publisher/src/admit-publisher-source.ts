/** How does one command admit its selected source before assembly? */
import { admitCurrentPublisherSource } from "./admit-current-publisher-source";
import { admitRetainedPublisherSource } from "./admit-retained-publisher-source";
import { PublishDigestRequestSchema } from "./declare-publisher-contracts";
import type { PublishDigestRequest } from "./declare-publisher-contracts";
import { checkControl } from "./publisher-base-git";
import type { PublisherBaseControl } from "./publisher-base-git";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { createDigestHandoffReader } from "./resolve-digest-artifact-inputs";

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
    const signal = AbortSignal.any([input.control.signal, deadline.signal]);
    if (request.source === "handoff") {
      const { prepared } = input;
      if (prepared.openHandoffArtifacts === undefined) throw new Error("Publisher startup has no handoff authority");
      if (request.mode === "publish" && !prepared.startup.writesAllowed) {
        throw new Error("Publisher startup does not permit writes");
      }
      const limits = input.limits.retained;
      const binding = await prepared.openHandoffArtifacts(request.work.run_id, limits, { ...input.control, signal });
      const { admission, links, workEvidence } = await createDigestHandoffReader({ ...binding, limits, signal }).readHandoff(request);
      checkControl(input.control);
      return { admission, links, workEvidence, writer: prepared.authority.authorize(request, admission), dispose: undefined };
    }
    const admitted = await admitCurrentPublisherSource({
      prepared: input.prepared, limits: input.limits.work, archiveLimits: input.limits.retained,
      signal,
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
