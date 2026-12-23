import assert from "node:assert/strict";
import { test } from "node:test";
import { createScoutHandler } from "../supabase/functions/scout-cron/handler.ts";

const scoutId = "00000000-0000-4000-8000-000000000001";
const scout = { id: scoutId, user_id: "owner" };

function harness({ owner = "owner", claimStatus = "accepted" } = {}) {
  const calls = [];
  const handler = createScoutHandler({
    serviceKey: "scheduler-only",
    corsHeaders: {},
    async getUser(token) {
      calls.push("getUser");
      return token === "owner-token" ? "owner" : token === "other-token" ? "other" : null;
    },
    async getScout(id, userId, token) {
      calls.push("getScout");
      assert.equal(id, scoutId);
      if (userId) assert.equal(token, `${userId}-token`);
      return owner === userId || userId === null ? scout : null;
    },
    async claim(id, runType, userId) {
      calls.push(`claim:${runType}:${userId}`);
      return { status: claimStatus, execution_id: claimStatus === "accepted" ? "execution" : undefined };
    },
    dispatch() {
      calls.push("dispatch");
    },
  });
  const request = (token, body = { scoutId }) =>
    handler(new Request("http://localhost/scout-cron", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: JSON.stringify(body),
    }));
  return { calls, request };
}

test("anonymous and invalid credentials do not read a scout or start work", async () => {
  for (const token of [undefined, "invalid"]) {
    const { calls, request } = harness();
    assert.equal((await request(token)).status, 401);
    assert.deepEqual(calls, token ? ["getUser"] : []);
  }
});

test("an unrelated user cannot claim or dispatch a scout", async () => {
  const { calls, request } = harness();
  assert.equal((await request("other-token")).status, 404);
  assert.deepEqual(calls, ["getUser", "getScout"]);
});

test("the owner can start a manual run", async () => {
  const { calls, request } = harness();
  assert.equal((await request("owner-token")).status, 202);
  assert.deepEqual(calls, ["getUser", "getScout", "claim:manual:owner", "dispatch"]);
});

test("the scheduler can start a due run without a user session", async () => {
  const { calls, request } = harness();
  assert.equal((await request("scheduler-only")).status, 202);
  assert.deepEqual(calls, ["getScout", "claim:scheduled:null", "dispatch"]);
});

test("cooldown, concurrent run and invalid input do not dispatch", async () => {
  for (const [status, expected] of [["cooldown", 429], ["busy", 409], ["not_due", 400]]) {
    const { calls, request } = harness({ claimStatus: status });
    assert.equal((await request("owner-token")).status, expected);
    assert.equal(calls.includes("dispatch"), false);
  }
  const { calls, request } = harness();
  assert.equal((await request("owner-token", { scoutId: "not-a-uuid" })).status, 400);
  assert.deepEqual(calls, ["getUser"]);
});
