/** How does an owned listener turn private startup controls into Publisher authority? */
import { preparePublisherAuthority } from "./prepare-publisher-authority";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { PublisherStartupSchema, readPublisherApiIdentity } from "./read-publisher-startup";
import type { PublisherStartup } from "./read-publisher-startup";

export async function preparePublisherStartup(input: {
  root: string;
  startup: PublisherStartup;
  pid: number;
  control: PublisherBaseControl;
  limits: PublisherBaseLimits;
}) {
  const startup = PublisherStartupSchema.parse(input.startup);
  const authority = await preparePublisherAuthority({
    repository: input.root,
    execution: {
      executionId: startup.run.run_id,
      attempt: startup.run.attempt,
      job: startup.job,
      revision: startup.revision,
      writesAllowed: startup.writesAllowed,
    },
    startupControl: input.control,
    limits: input.limits,
  });
  return { startup, authority, identity: readPublisherApiIdentity(startup, input.pid) };
}
