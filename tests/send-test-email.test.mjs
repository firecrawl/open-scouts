import assert from "node:assert/strict";
import { test } from "node:test";
import { createSendTestEmailHandler } from "../supabase/functions/send-test-email/handler.ts";

const ownerId = "00000000-0000-4000-8000-000000000001";
const otherId = "00000000-0000-4000-8000-000000000002";

function harness() {
  const calls = [];
  const handler = createSendTestEmailHandler({
    corsHeaders: {},
    resendApiKey: "resend-key",
    async getUser(token) {
      calls.push("getUser");
      return token === "owner-token" ? ownerId : token === "other-token" ? otherId : null;
    },
    async getUserById(userId) {
      calls.push(`getUserById:${userId}`);
      return { email: `${userId}@example.com` };
    },
    async sendEmail(to) {
      calls.push(`sendEmail:${to}`);
      return new Response(JSON.stringify({ success: true, message: `Test email sent to ${to}`, emailId: "email-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  const request = (token, body = { userId: ownerId }) =>
    handler(new Request("http://localhost/send-test-email", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    }));
  return { calls, request };
}

test("anonymous and invalid callers cannot send email", async () => {
  for (const token of [undefined, "invalid"]) {
    const { calls, request } = harness();
    assert.equal((await request(token)).status, 401);
    assert.deepEqual(calls, token ? ["getUser"] : []);
  }
});

test("a caller cannot send a test email to another user", async () => {
  const { calls, request } = harness();
  const response = await request("other-token", { userId: ownerId });
  assert.equal(response.status, 403);
  assert.deepEqual(calls, ["getUser"]);
});

test("the owner can send a test email to their own address", async () => {
  const { calls, request } = harness();
  const response = await request("owner-token");
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ["getUser", `getUserById:${ownerId}`, `sendEmail:${ownerId}@example.com`]);
});

test("missing userId is rejected after authentication", async () => {
  const { calls, request } = harness();
  assert.equal((await request("owner-token", {})).status, 400);
  assert.deepEqual(calls, ["getUser"]);
});
