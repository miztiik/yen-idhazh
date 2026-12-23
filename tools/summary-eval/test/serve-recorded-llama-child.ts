/** Serve recorded llama-server /health, /props, /apply-template, and /v1/chat/completions over loopback. */
export {};

const port = Number(Bun.argv[2]!);
const modelPath = Bun.argv[3]!;
const modelAlias = Bun.argv[4]!;
const summaryReply = await Bun.file(Bun.argv[5]!).text();
const finishReason = Bun.argv[6] ?? "stop";

function renderChatMl(
  messages: readonly { role: string; content: string }[],
  enableThinking: boolean,
): string {
  const renderedTurns = messages
    .map(msg => `<|im_start|>${msg.role}\n${msg.content}<|im_end|>\n`)
    .join("");
  const suffix = enableThinking ? "<|im_start|>assistant\n<think>\n" : "<|im_start|>assistant\n";
  return `${renderedTurns}${suffix}`;
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") {
      return Response.json({ status: "ok" });
    }
    if (req.method === "GET" && url.pathname === "/props") {
      return Response.json({
        model_path: modelPath, model_alias: modelAlias, build_info: "b1-recorded",
        default_generation_settings: { n_ctx: 8192 }, total_slots: 1,
      });
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      return Response.json({ data: [{ id: modelAlias }] });
    }
    if (req.method === "POST" && url.pathname === "/apply-template") {
      const body = await req.json() as {
        messages: { role: string; content: string }[];
        chat_template_kwargs?: { enable_thinking?: boolean };
      };
      const thinking = Boolean(body.chat_template_kwargs?.enable_thinking);
      return Response.json({ prompt: renderChatMl(body.messages, thinking) });
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      const body = await req.json() as { response_format?: { json_schema?: { name?: string } } };
      const content = body.response_format?.json_schema?.name === "proof"
        ? '{"title":"ready"}'
        : JSON.stringify({
          title: "Town Library Reading Room", summary: summaryReply,
        });
      return Response.json({
        model: modelAlias,
        choices: [
          {
            index: 0,
            finish_reason: finishReason,
            message: {
              content,
              reasoning_content: null,
            },
          },
        ],
      });
    }
    return new Response("Not Found", { status: 404 });
  },
});

const shutdown = () => {
  void server.stop(true).finally(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
