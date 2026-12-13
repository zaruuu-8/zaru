import Fastify from "fastify";
import { z } from "zod";

const server = Fastify({
  logger: {
    redact: ["req.headers.authorization", "body.apiKey", "body.token"]
  }
});

server.get("/health", async () => ({
  ok: true,
  service: "zaru-local-backend",
  demoMode: process.env.ZARU_DEMO_MODE !== "false"
}));

server.post("/v1/realtime/session", async () => ({
  unavailableReason:
    "Realtime voice requires a configured provider and temporary session credential flow. Demo mode keeps voice controls local."
}));

server.post("/v1/provider/test", async (request) => {
  const schema = z.object({ provider: z.enum(["openai", "demo", "exa"]).default("demo") });
  const input = schema.parse(request.body ?? {});
  return {
    provider: input.provider,
    configured: input.provider === "demo",
    message: input.provider === "demo" ? "Demo provider is available." : "Provider credentials are not configured."
  };
});

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.ZARU_BACKEND_PORT ?? 4787);
  await server.listen({ port, host: "127.0.0.1" });
}

export { server };
