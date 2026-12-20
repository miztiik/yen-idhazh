/** How does the publisher distinguish invalid inputs from failed publication checks? */
export class PublisherCommandError extends Error {
  constructor(
    readonly code: "INPUT" | "CHECK",
    message: string,
    cause: unknown,
  ) {
    super(message, { cause });
    this.name = "PublisherCommandError";
  }
}
