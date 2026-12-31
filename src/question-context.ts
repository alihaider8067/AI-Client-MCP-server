import { createHmac, timingSafeEqual } from "node:crypto";

const secret = process.env.AUTH_SECRET ?? "";
if (secret.length < 32) {
  throw new Error("AUTH_SECRET must be at least 32 characters");
}

export function createQuestionToken(seconds = 300): string {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const nonce = createHmac("sha256", secret)
    .update(`${exp}:${process.pid}:${Math.random()}:${Date.now()}`)
    .digest("base64url");
  const payload = `${exp}.${nonce}`;
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}

export function validQuestionToken(token: string): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const exp = Number(parts[0]);
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", secret).update(payload).digest();

  let actual: Buffer;
  try {
    actual = Buffer.from(parts[2], "base64url");
  } catch {
    return false;
  }

  return Number.isFinite(exp) &&
    exp > Math.floor(Date.now() / 1000) &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected);
}
