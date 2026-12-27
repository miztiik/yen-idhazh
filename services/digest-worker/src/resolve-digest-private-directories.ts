/** Refuse overlapping item, performance and capture directories. */
import { resolveDigestPerformanceDirectory } from "./resolve-digest-performance-directory";

export async function resolveDigestPrivateDirectories(input: {
  itemsDirectory: string;
  performanceDirectory: string;
  captureDirectory?: string;
  visualAttemptStateRoot?: string;
}): Promise<{ performanceDirectory: string; captureDirectory?: string; visualAttemptStateRoot?: string }> {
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
  let visualAttemptStateRoot: string | undefined;
  if (input.visualAttemptStateRoot !== undefined) {
    visualAttemptStateRoot = await resolveDigestPerformanceDirectory(input.itemsDirectory, input.visualAttemptStateRoot);
    if (captureDirectory !== undefined) {
      visualAttemptStateRoot = await resolveDigestPerformanceDirectory(captureDirectory, visualAttemptStateRoot);
    }
  }
  return { performanceDirectory, captureDirectory, visualAttemptStateRoot };
}
