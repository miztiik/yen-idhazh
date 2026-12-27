/** How low or high could a share measured on weighted cases honestly be? */
import { probit } from "simple-statistics";

/**
 * The Wilson score interval of a weighted share, its cases counted as Kish's effective number, so a few heavy cases
 * do not count as many. Null without cases.
 */
export function boundShare(
  cases: readonly { weight: number; hit: boolean }[], confidence: number,
): { share: number; low: number; high: number; effective: number } | null {
  const total = cases.reduce((sum, one) => sum + one.weight, 0);
  if (total === 0) return null;
  const share = cases.reduce((sum, one) => sum + (one.hit ? one.weight : 0), 0) / total;
  const effective = total ** 2 / cases.reduce((sum, one) => sum + one.weight ** 2, 0);
  const z = probit((1 + confidence) / 2);
  const centre = share + z * z / (2 * effective);
  const spread = z * Math.sqrt(share * (1 - share) / effective + z * z / (4 * effective ** 2));
  const scale = 1 + z * z / effective;
  return { share, low: Math.max(0, (centre - spread) / scale), high: Math.min(1, (centre + spread) / scale), effective };
}
