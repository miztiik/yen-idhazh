/** How is one host Parquet file rewritten as hardware-only and serving-retained layouts? */
import { readFile, writeFile } from "node:fs/promises";
import { Int64, Table, tableFromIPC, vectorFromArray } from "apache-arrow";
import initializeParquet, { readMetadata, readParquet } from "parquet-wasm/esm";
import { z } from "zod";
import { CompressionSchema } from "@idhazh/common-contracts";
import { serializeParquet } from "../src/parquet/wasm-serializer";

const RequestSchema = z.strictObject({
  source: z.string().min(1),
  retained: z.string().min(1),
  hardware: z.string().min(1),
});
const legacyServingColumns = new Set([
  "model_load_ms", "server_prompt_tokens", "server_prompt_seconds",
]);
const request = RequestSchema.parse(await Bun.stdin.json());
const bytes = await readFile(request.source);
await initializeParquet();
const metadata = readMetadata(bytes);
const footer = new Map<string, string>();
try {
  for (const [key, value] of metadata.fileMetadata().keyValueMetadata()) {
    if (typeof key !== "string" || typeof value !== "string") {
      throw new TypeError("Parquet footer metadata must contain string pairs");
    }
    if (key !== "ARROW:schema") footer.set(key, value);
  }
} finally {
  metadata.free();
}
const table = tableFromIPC(readParquet(bytes).intoIPCStream());
const retained = table.assign(new Table({
  job_seconds: vectorFromArray(Array.from({ length: table.numRows }, () => 45n), new Int64()),
}));
const hardwareFields = table.schema.fields
  .map(field => field.name)
  .filter(name => !legacyServingColumns.has(name));
const hardware = table.select(hardwareFields);
const compression = CompressionSchema.parse(footer.get("compression"));
await writeFile(request.retained, (await serializeParquet(retained, footer, compression)).data);
await writeFile(request.hardware, (await serializeParquet(hardware, footer, compression)).data);
