/** Refuse overlapping item, performance, capture and evidence directories. */
import { resolveDigestPerformanceDirectory } from "./resolve-digest-performance-directory";

export async function resolveDigestPrivateDirectories(input: {
  itemsDirectory: string;
  performanceDirectory: string;
  captureDirectory?: string;
  evidenceDirectory?: string;
  visualAttemptStateRoot?: string;
}): Promise<{ performanceDirectory: string; captureDirectory?: string; evidenceDirectory?: string;
  visualAttemptStateRoot?: string }> {
  const performanceDirectory = await resolveDigestPerformanceDirectory(input.itemsDirectory, input.performanceDirectory);
  const others = [input.itemsDirectory, performanceDirectory];
  const resolvePrivate = async (directory: string | undefined): Promise<string | undefined> => {
    if (directory === undefined) return undefined;
    let result = directory;
    for (const other of others) result = await resolveDigestPerformanceDirectory(other, result);
    others.push(result);
    return result;
  };
  const captureDirectory = await resolvePrivate(input.captureDirectory);
  const evidenceDirectory = await resolvePrivate(input.evidenceDirectory);
  let visualAttemptStateRoot: string | undefined;
  if (input.visualAttemptStateRoot !== undefined) {
    visualAttemptStateRoot = await resolveDigestPerformanceDirectory(input.itemsDirectory, input.visualAttemptStateRoot);
    for (const directory of [captureDirectory, evidenceDirectory]) {
      if (directory !== undefined) visualAttemptStateRoot = await resolveDigestPerformanceDirectory(directory, visualAttemptStateRoot);
    }
  }
  return { performanceDirectory, captureDirectory, evidenceDirectory, visualAttemptStateRoot };
}
