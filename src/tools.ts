import "./env.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import pg from "pg";
import { z } from "zod";
import { isRelated } from "./check.js";
import { embedTexts, toVectorLiteral } from "./embeddings.js";
import { createQuestionToken, validQuestionToken } from "./question-context.js";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSLMODE === "disable" ? false : { rejectUnauthorized: false },
});
pool.on("error", error => console.error("PostgreSQL pool error:", error.message));

export const query = async (sql: string, params: unknown[] = []) =>
  (await pool.query(sql, params)).rows;

const reply = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
});

const noContext = () =>
  reply({ error: "Pehle check_question chalayein. Ye tool sirf allowed Northwind sawal ke liye milta hai." });

function requireContext(token: string): boolean {
  return validQuestionToken(token);
}

const contextSchema = {
  token: z.string().describe("Short-lived token returned only by check_question"),
};

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "northwind-rag", version: "1.0.0" },
    {
      instructions:
        "MANDATORY PRE-FLIGHT: Before answering, reasoning from your own knowledge, or calling ANY tool—including web search—for EVERY user message, call check_question with the exact current message and wait for its result. " +
        "If the host asks permission to call check_question, ask the user to approve and wait; the approval request is not a check result. " +
        "If check_question returns allowed=false or a check failure, stop and reply only with its refusal message. Do not call any other tool and do not answer from general knowledge. " +
        "If check_question is unavailable, approval is denied, or it has not returned a result for the current message, do not answer. " +
        "If allowed=true, answer only from the returned Northwind context and database tool results. " +
        "Every data tool requires the short-lived token returned by check_question. " +
        "Never use general knowledge or web search. Delete, remove, drop, and truncate operations are out of scope. " +
        "Ask for explicit user approval before any supported create or update.",
    },
  );

  server.tool(
    "check_question",
    "MANDATORY FIRST TOOL FOR EVERY USER MESSAGE. Pass the exact current user message and wait for this result before answering, using your own knowledge, or calling ANY other tool, including web search. If the host requests approval, ask the user to approve this check and wait for the result; an approval prompt is not a result. If allowed=false or the check fails, reply only with its refusal message and do not use any other tool. If this tool is unavailable, approval is denied, or it has not returned for this message, do not answer. For allowed=true, it returns Northwind context and a short-lived token required by every data tool.",
    {
      question: z.string().trim().min(1),
      history: z.array(z.string()).max(3).default([]),
    },
    async ({ question, history }) => {
      try {
        const [embedding] = await embedTexts([question]);
        const hits = await query(
          `SELECT content,
                  1 - (embedding <=> $1::vector) AS score
             FROM knowledge_chunks
            ORDER BY embedding <=> $1::vector
            LIMIT 5`,
          [toVectorLiteral(embedding)],
        );

        const threshold = Number(process.env.RAG_MIN_SCORE ?? "0.35");
        const ragRelated = Boolean(hits[0] && Number(hits[0].score) >= threshold);
        const guardRelated = await isRelated(question, history);

        if (!ragRelated || !guardRelated) {
          return reply({
            allowed: false,
            message: "I can only answer questions about the Northwind database.",
          });
        }

        return reply({
          allowed: true,
          context: hits.map((hit: { content: string; score: number }) => ({
            content: hit.content,
            score: Number(hit.score),
          })),
          token: createQuestionToken(),
        });
      } catch (error) {
        console.error("check_question failed:", error);
        return reply({
          allowed: false,
          message: "The question could not be checked. No database access was granted.",
        });
      }
    },
  );

  server.tool(
    "get_schema",
    "List public Northwind tables and columns.",
    contextSchema,
    async ({ token }) => {
      if (!requireContext(token)) return noContext();
      return reply(await query(
        `SELECT table_name,
                string_agg(column_name, ', ' ORDER BY ordinal_position) AS columns
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name NOT IN ('app_users', 'knowledge_chunks')
          GROUP BY table_name
          ORDER BY table_name`,
      ));
    },
  );

  server.tool(
    "run_select",
    "Run one read-only SELECT statement with a maximum of 200 rows.",
    {
      ...contextSchema,
      sql: z.string().trim().min(1),
      offset: z.number().int().min(0).default(0),
    },
    async ({ token, sql, offset }) => {
      if (!requireContext(token)) return noContext();

      const statement = sql.trim().replace(/;$/, "");
      if (!/^select\b/i.test(statement)) {
        return reply({ error: "Only a single SELECT statement is allowed." });
      }
      if (/\b(insert|update|delete|drop|truncate|alter|create|grant|revoke|call|copy)\b/i.test(statement)) {
        return reply({ error: "Write or schema commands are not allowed." });
      }
      if (/(?:\b(?:pg_|dblink|lo_|file_|set_config)\w*)/i.test(statement)) {
        return reply({ error: "System and extension functions are not allowed." });
      }

      const db = await pool.connect();
      try {
        await db.query("BEGIN READ ONLY");
        await db.query("SET LOCAL statement_timeout = 5000");
        const rows = await db.query(
          `SELECT * FROM (${statement}\n) q LIMIT 200 OFFSET $1`,
          [offset],
        );
        return reply(rows.rows);
      } catch (error) {
        return reply({ error: (error as Error).message });
      } finally {
        await db.query("ROLLBACK").catch(() => undefined);
        db.release();
      }
    },
  );

  server.tool(
    "top_products",
    "Return the top 5 products by quantity sold.",
    contextSchema,
    async ({ token }) => {
      if (!requireContext(token)) return noContext();
      return reply(await query(
        `SELECT p.product_name, SUM(d.quantity) AS total_sold
           FROM order_details d
           JOIN products p ON p.product_id = d.product_id
          GROUP BY p.product_name
          ORDER BY total_sold DESC
          LIMIT 5`,
      ));
    },
  );

  server.tool(
    "find_product",
    "Find products by name with price and stock.",
    { ...contextSchema, name: z.string().trim().min(1) },
    async ({ token, name }) => {
      if (!requireContext(token)) return noContext();
      return reply(await query(
        `SELECT product_id, product_name, unit_price, units_in_stock, discontinued
           FROM products
          WHERE product_name ILIKE $1
          LIMIT 50`,
        [`%${name}%`],
      ));
    },
  );

  server.tool(
    "customer_history",
    "Find customer order history by customer ID or company name.",
    {
      ...contextSchema,
      customer: z.string().trim().min(1),
      offset: z.number().int().min(0).default(0),
    },
    async ({ token, customer, offset }) => {
      if (!requireContext(token)) return noContext();
      return reply(await query(
        `SELECT c.customer_id, c.company_name, o.order_id, o.order_date::text AS order_date,
                p.product_id, p.product_name, d.quantity, d.unit_price, d.discount
           FROM customers c
           JOIN orders o ON o.customer_id = c.customer_id
           JOIN order_details d ON d.order_id = o.order_id
           JOIN products p ON p.product_id = d.product_id
          WHERE c.customer_id ILIKE $1 OR c.company_name ILIKE $1
          ORDER BY o.order_date DESC, o.order_id DESC, p.product_id
          LIMIT 200 OFFSET $2`,
        [`%${customer}%`, offset],
      ));
    },
  );

  server.tool(
    "create_customer",
    "Create a customer record. Requires explicit user approval.",
    {
      ...contextSchema,
      customer_id: z.string().trim().length(5),
      company_name: z.string().trim().min(1).max(40),
      address: z.string().trim().max(60).optional(),
      phone: z.string().trim().max(24).optional(),
    },
    async ({ token, customer_id, company_name, address, phone }) => {
      if (!requireContext(token)) return noContext();
      return reply(await query(
        `INSERT INTO customers (customer_id, company_name, address, phone)
         VALUES ($1,$2,$3,$4)
         RETURNING customer_id, company_name, address, phone`,
        [customer_id.toUpperCase(), company_name, address ?? null, phone ?? null],
      ));
    },
  );

  server.tool(
    "update_customer",
    "Update a customer's address or phone. Requires explicit user approval.",
    {
      ...contextSchema,
      customer_id: z.string().trim().length(5),
      address: z.string().trim().max(60).optional(),
      phone: z.string().trim().max(24).optional(),
    },
    async ({ token, customer_id, address, phone }) => {
      if (!requireContext(token)) return noContext();
      const fields = [
        { column: "address", value: address },
        { column: "phone", value: phone },
      ].filter((field): field is { column: string; value: string } => field.value !== undefined);

      if (fields.length === 0) {
        return reply({ error: "Provide address or phone to update." });
      }
      const setClause = fields.map((field, index) => `${field.column}=$${index + 2}`).join(", ");
      const rows = await query(
        `UPDATE customers SET ${setClause} WHERE customer_id=$1
         RETURNING customer_id, company_name, address, phone`,
        [customer_id.toUpperCase(), ...fields.map(field => field.value)],
      );
      return reply(rows[0] ?? { error: "Customer not found" });
    },
  );

  return server;
}
