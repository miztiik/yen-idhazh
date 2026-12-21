/** Identify request failures without carrying any private data out of the operation. */
export class ClusterDeadlineError extends Error {}
export class ClusterInputError extends Error {}
export class ClusterWorkLimitError extends Error {}
export class ClusterEncoderError extends Error {}
export class ClusterTopStoriesError extends Error {}
