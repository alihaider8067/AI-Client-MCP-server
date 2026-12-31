import "./env.js";
import express from "express";
import {
  mcpAuthRouter,
  getOAuthProtectedResourceMetadataUrl,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { provider, loginRouter } from "./auth.js";
import { createServer } from "./tools.js";

const port = Number(process.env.PORT) || 3000;
const productionUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL ||
  process.env.VERCEL_URL ||
  process.env.RENDER_EXTERNAL_URL;
const baseUrl = productionUrl
  ? `https://${productionUrl.replace(/^https?:\/\//, "")}`
  : process.env.BASE_URL || `http://localhost:${port}`;

const base = new URL(baseUrl);
const mcpUrl = new URL("/mcp", base);
const app = express();
app.set("trust proxy", 1);

app.use(mcpAuthRouter({
  provider,
  issuerUrl: base,
  resourceServerUrl: mcpUrl,
}));
app.use(loginRouter);

const auth = requireBearerAuth({
  verifier: provider,
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
});

app.post("/mcp", auth, express.json(), async (req, res) => {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

app.all("/mcp", auth, (_req, res) => {
  res.status(405).end();
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "northwind-rag-mcp" });
});

app.listen(port, () => {
  console.log(`Northwind MCP: ${mcpUrl.href}`);
});
