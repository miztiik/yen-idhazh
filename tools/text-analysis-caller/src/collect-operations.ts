/** How are independent GLiNER extraction and classification operations awaited together? */

export interface Outcome {
  readonly result?: Record<string, unknown>;
  readonly error?: string;
  readonly incomplete?: boolean;
}

export async function collectGlinerOperations(
  ner: Promise<Outcome>,
  classification: Promise<Outcome>,
): Promise<[Outcome, Outcome]> {
  const [nerSettled, classificationSettled] = await Promise.allSettled([ner, classification]);
  if (nerSettled.status === "rejected") {
    throw nerSettled.reason;
  }
  if (classificationSettled.status === "rejected") {
    throw classificationSettled.reason;
  }
  return [nerSettled.value, classificationSettled.value];
}
