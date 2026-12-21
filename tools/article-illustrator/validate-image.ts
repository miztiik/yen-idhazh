/** Verify a bounded runtime PNG before allowing its bytes into a report. */
import { PNG } from "pngjs";
import { IllustratorError, sha256 } from "./declare-batch";
import type { RenderedImage } from "./declare-batch";
import type { Settings } from "./load-settings";

const HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function validateImage(encoded: string, limits: Settings["limits"]): RenderedImage {
  if (encoded.length > 4 * Math.ceil(limits.max_png_bytes / 3) || encoded.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new IllustratorError("Invalid encoded PNG.");
  const png = Buffer.from(encoded, "base64");
  if (png.length < 33 || png.length > limits.max_png_bytes || !png.subarray(0, 8).equals(HEADER) ||
      png.readUInt32BE(8) !== 13 || png.toString("ascii", 12, 16) !== "IHDR" ||
      png.readUInt32BE(16) !== limits.width || png.readUInt32BE(20) !== limits.height) {
    throw new IllustratorError("PNG size or dimensions do not match the run.");
  }
  try {
    PNG.sync.read(png, { checkCRC: true });
  } catch (error) {
    throw new IllustratorError("Runtime returned an unreadable PNG.", { cause: error });
  }
  return { png, width: limits.width, height: limits.height, sha256: sha256(png) };
}
