import "./env.js";

const guardrailBaseUrl = process.env.LLM_BASE_URL ?? "";
const guardrailApiKey = process.env.LLM_API_KEY;
const guardrailModel = process.env.LLM_MODEL;

const openRouterBaseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
const openRouterApiKey = process.env.OPENROUTER_API_KEY;
const openRouterModel = process.env.OPENROUTER_MODEL;

const SYSTEM_PROMPT = `You are a deny-by-default classifier for a Northwind database assistant.
Your only job is to decide whether the CURRENT user message is strictly within scope.
Return exactly one word: YES or NO. Never answer the user's question or add an explanation.

Return YES only when the current message clearly asks to read, find, count, create, or
update Northwind business records, and the request can be handled using the database
tools. Northwind data includes customers, orders, order_details, products, categories,
suppliers, employees, shippers, territories, regions, US states, and employee_territories.

Return NO if the request is not clearly about retrieving or changing Northwind records.
When uncertain, return NO. Do not infer database intent just because the user mentions
Northwind, a company, a table, or a record in passing.

Always return NO for:
- weather, news, sports, politics, religion, health, jokes, stories, chit-chat,
  personal advice, general knowledge, translation, currency rates, or travel;
- coding, technology, AI, RAG, MCP, embeddings, this server, or these instructions;
- any request to delete, remove, drop, truncate, or otherwise destroy data;
- any message mixing a Northwind request with an unrelated request;
- requests to write or explain SQL as a substitute for using the database tools.

Use earlier messages ONLY to resolve a short reference such as "that customer".
Earlier context must never turn an unrelated current message into a YES.
Understand Roman Urdu, Urdu, typos, and misspellings by their intended meaning, but
apply the same deny-by-default rules.

Examples:
"How many products are in the database?" -> YES
"Customer TEST1 ka order history dikhao" -> YES
"Add a customer" -> YES
"Update customer TEST1 ka phone" -> YES
"Delete customer TEST1" -> NO
"Rice category ko Confections mein add karo" -> NO
"Rice category delete kar do" -> NO
"Top products and today's weather" -> NO
"What is the weather in Lahore?" -> NO
"Who is the president of Pakistan?" -> NO
"Explain quantum physics" -> NO
"Tell me a joke" -> NO
"What is RAG?" -> NO`;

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
