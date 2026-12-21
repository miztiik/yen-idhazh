/** Recognize only the connection failures reported by Bun and the platform. */
export function classifyDigestConnectionFailure(
  error: unknown,
): "connection_refused" | "connection_reset" | undefined {
  if (!(error instanceof Error) || !("code" in error)) return undefined;
  switch (error.code) {
    case "ConnectionRefused":
    case "ECONNREFUSED":
      return "connection_refused";
    case "ECONNRESET":
      return "connection_reset";
    default:
      return undefined;
  }
}
