import assert from "node:assert/strict";
import test from "node:test";

process.env.AUTH_SECRET = "test-auth-secret-that-is-at-least-32-characters";
const access = await import("../src/question-context.js");

test("question token is accepted while valid", () => {
  const token = access.createQuestionToken(300);
  assert.equal(access.validQuestionToken(token), true);
});

test("tampered question token is rejected", () => {
  const token = access.createQuestionToken(300);
  assert.equal(access.validQuestionToken(`${token}x`), false);
});

test("malformed question token is rejected", () => {
  assert.equal(access.validQuestionToken("bad-token"), false);
});
