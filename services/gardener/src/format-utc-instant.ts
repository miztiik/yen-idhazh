/** How is an instant spelled in a Gardener record: UTC, to the second? */
export function formatUtcInstant(milliseconds: number): string {
  return new Date(milliseconds).toISOString().replace(/\.\d{3}Z$/, "Z");
}
