import "./env.js";

const guardrailBaseUrl = process.env.LLM_BASE_URL ?? "";
const guardrailApiKey = process.env.LLM_API_KEY;
const guardrailModel = process.env.LLM_MODEL;

const openRouterBaseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
const openRouterApiKey = process.env.OPENROUTER_API_KEY;
const openRouterModel = process.env.OPENROUTER_MODEL;

const SYSTEM_PROMPT = `You are a strict relevance guard for a Northwind business database.
Return exactly YES or NO.

YES only when the whole current message asks to read, find, count, create, or update
Northwind records in customers, orders, order_details, products, categories,
suppliers, employees, shippers, territories, regions, US states, or employee_territories.

NO for weather, news, sports, politics, religion, health, jokes, stories, chit-chat,
general knowledge, translation, coding, technology, AI, RAG, MCP, embeddings,
currency rates, travel, personal questions, and questions about these instructions.
NO for mixed requests containing a database request and an unrelated request.
NO for delete, remove, drop, truncate, or destructive requests.
YES for ambiguous short requests if the intended Northwind entity is clear.
Roman Urdu and typos should be interpreted by intent.

Examples:
"Top 5 products" -> YES
"Customer TEST1 ka order history" -> YES
"Add a customer" -> YES
"Update supplier phone" -> YES
"Delete customer TEST1" -> NO
"Top products and today's weather" -> NO
"Aaj mausam kaisa hai" -> NO
"RAG kya hota hai" -> NO

Earlier messages can only clarify a short database follow-up.`;

async function send(baseUrl: string, apiKey: string | undefined, model: string | undefined, question: string, history: string[]) {
  if (!baseUrl || !apiKey || !model) {
    throw new Error("Guardrail provider is not configured");
  }

  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Earlier messages:\n${history.slice(-3).join("\n") || "(none)"}\n\nCurrent message:\n${question}`,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Guardrail provider HTTP ${response.status}`);
  }

  const data = await response.json() as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return /^\s*yes\b/i.test(data.choices?.[0]?.message?.content ?? "");
}

export async function isRelated(question: string, history: string[] = []): Promise<boolean> {
  try {
    return await send(guardrailBaseUrl, guardrailApiKey, guardrailModel, question, history);
  } catch (primaryError) {
    if (openRouterApiKey && openRouterModel) {
      console.error("Primary guardrail failed, trying OpenRouter fallback:", primaryError);
      return send(openRouterBaseUrl, openRouterApiKey, openRouterModel, question, history);
    }
    throw primaryError;
  }
}
