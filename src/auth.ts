import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import type { OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import express from "express";
import { query } from "./tools.js";

const secret = process.env.AUTH_SECRET ?? "";
if (secret.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters");
const key = createHash("sha256").update(secret).digest();
const now = () => Math.floor(Date.now() / 1000);

function seal(type: string, data: object, seconds: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = JSON.stringify({ ...data, type, exp: now() + seconds, jti: randomUUID() });
  const encrypted = Buffer.concat([cipher.update(body, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function open(type: string, token: string): any {
  try {
    const buffer = Buffer.from(token, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      buffer.subarray(0, 12),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(buffer.subarray(12, 28));
    const data = JSON.parse(
      Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString(),
    );
    return data.type === type && data.exp > now() ? data : null;
  } catch {
    return null;
  }
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);

const loginPage = (request: string, target: string, error = "") => `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Northwind Login</title>
<body style="font-family:sans-serif;max-width:320px;margin:10vh auto;padding:0 16px">
<h2>Northwind Login</h2>
<p>After login you will return to <b>${escapeHtml(target)}</b>.</p>
<p style="color:#c00">${escapeHtml(error)}</p>
<form method="post" action="/login">
  <input type="hidden" name="request" value="${escapeHtml(request)}">
  <p><input name="username" placeholder="Username" required></p>
  <p><input name="password" type="password" placeholder="Password" required></p>
  <button type="submit">Login</button>
</form>
</body>`;

const used = new Set<string>();

export const provider: OAuthServerProvider = {
  clientsStore: {
    getClient(id) {
      const data = open("client", id);
      return data ? { ...data.client, client_id: id } : undefined;
    },
    registerClient(client) {
      return { ...client, client_id: seal("client", { client }, 365 * 86400) };
    },
  },

  async authorize(client, params, res) {
    const request = seal("request", {
      clientId: client.client_id,
      redirectUri: params.redirectUri,
      challenge: params.codeChallenge,
      state: params.state,
    }, 600);
    res.type("html").send(loginPage(request, new URL(params.redirectUri).host));
  },

  async challengeForAuthorizationCode(_client, code) {
    const data = open("code", code);
    if (!data) throw new InvalidGrantError("Invalid code");
    return data.challenge;
  },

  async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
    const data = open("code", code);
    if (
      !data ||
      data.clientId !== client.client_id ||
      used.has(data.jti) ||
      (redirectUri && redirectUri !== data.redirectUri)
    ) {
      throw new InvalidGrantError("Invalid code");
    }
    used.add(data.jti);
    const refresh = seal("refresh", {
      clientId: client.client_id,
      user: data.user,
    }, 8 * 3600);
    return {
      access_token: seal("access", { clientId: client.client_id, user: data.user }, 3600),
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: refresh,
    };
  },

  async exchangeRefreshToken(client, token) {
    const data = open("refresh", token);
    if (!data || data.clientId !== client.client_id) {
      throw new InvalidGrantError("Login again");
    }
    return {
      access_token: seal("access", { clientId: client.client_id, user: data.user }, 3600),
      token_type: "bearer",
      expires_in: 3600,
      refresh_token: token,
    };
  },

  async verifyAccessToken(token) {
    const data = open("access", token);
    if (!data) throw new InvalidTokenError("Login required");
    return {
      token,
      clientId: data.clientId,
      scopes: [],
      expiresAt: data.exp,
      extra: { user: data.user },
    };
  },
};

const attempts = new Map<string, { count: number; until: number }>();
export const loginRouter = express.Router();

loginRouter.post("/login", express.urlencoded({ extended: false }), async (req, res) => {
  const { request = "", username = "", password = "" } = req.body ?? {};
  const requestData = open("request", String(request));
  if (!requestData) {
    res.status(400).send("Login expired. Connect again from your AI client.");
    return;
  }

  const ip = req.ip ?? "";
  let attempt = attempts.get(ip);
  if (!attempt || attempt.until < now()) {
    attempt = { count: 0, until: now() + 900 };
    attempts.set(ip, attempt);
  }
  if (++attempt.count > 10) {
    res.status(429).send("Too many attempts. Try again in 15 minutes.");
    return;
  }

  try {
    const [row] = await query(
      "SELECT check_login($1, $2) AS ok",
      [String(username), String(password)],
    );
    if (!row?.ok) {
      res.status(401).send(loginPage(
        String(request),
        new URL(requestData.redirectUri).host,
        "Wrong username or password",
      ));
      return;
    }
  } catch (error) {
    console.error("Login database error:", error);
    res.status(500).send("Database error");
    return;
  }

  const redirect = new URL(requestData.redirectUri);
  redirect.searchParams.set("code", seal("code", {
    clientId: requestData.clientId,
    redirectUri: requestData.redirectUri,
    challenge: requestData.challenge,
    user: String(username),
  }, 120));
  if (requestData.state) redirect.searchParams.set("state", requestData.state);
  res.redirect(302, redirect.href);
});
