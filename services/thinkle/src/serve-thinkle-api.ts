/** How is one Thinkle listener started, with the model server's lease when the job holds one? */
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { SERVING_BINDING_ENV } from "@idhazh/llama-serving/binding";
import { createThinkleApp } from "./create-thinkle-app";
import { createThinkleGenerator } from "./generate-thinkle-reply";
import { loadThinkleConfig } from "./load-thinkle-config";

/** Model calls take minutes, so no idle timeout closes a waiting request. */
export async function startThinkleApi(root: string, onReply?: Parameters<typeof createThinkleGenerator>[2]) {
  const config = await loadThinkleConfig(root);
  const { settings } = config;
  const generate = process.env[SERVING_BINDING_ENV] === undefined ? null
    : await createThinkleGenerator(root, settings, onReply);
  const { hostname, port } = settings.api;
  return serveApiApp(
    { hostname, port, idle_timeout_seconds: 0 },
    createApiApp({ name: "thinkle", create: () => createThinkleApp({ root, config, generate }) }),
  );
}

async function serveUntilStopped() {
  const server = await startThinkleApi(process.cwd());
  await new Promise<void>(resolve => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
  });
  await server.stop();
}

if (import.meta.main) await serveUntilStopped();
