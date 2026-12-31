# Northwind RAG MCP Server

This server exposes an OAuth-protected MCP endpoint for Northwind database read/create/update operations.

## Setup

1. Copy `.env.example` to `.env` and set `DATABASE_URL`, `AUTH_SECRET`, and guardrail provider values.
2. Run `sql/setup.sql` in Neon once.
3. Run `sql/check-login.sql` and create app users with `pgcrypto`.
4. Build and start:

```powershell
npm install
npm run build
npm run index:knowledge
npm start
```

MCP URL:

```text
http://localhost:3000/mcp
```

For deployment, set `BASE_URL` or the hosting provider URL and environment variables, then deploy.

## Final request flow

```text
AI client -> OAuth login -> /mcp
           -> check_question(question)
           -> embedding + knowledge_chunks vector search
           -> vector score + LLM guard
           -> allowed=false: refusal, no token
           -> allowed=true: context + 5-minute token
           -> data tool(token)
           -> server verifies token
           -> Neon PostgreSQL
```

Delete/drop/truncate tools do not exist, and database access must use a restricted PostgreSQL role.
