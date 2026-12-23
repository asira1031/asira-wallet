import { test } from "node:test";
import assert from "node:assert/strict";
import { createAccount } from "../lib/signup-flow.ts";

const details = { fullName: "Test User", email: "test@example.invalid", mobile: "09123456789", birthday: "2000-01-01", birthPlace: "Test", pin: "123456" };
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("successful signup signs in using the same phone and PIN without OTP", async () => {
  const calls = [];
  const result = await createAccount(details, async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body), credentials: options.credentials });
    return url === "/api/manny-pay/signup" ? reply({ ok: true }) : reply({ ok: true, wallet: { fullName: "Test User", mobile: details.mobile } });
  });
  assert.equal(result.status, "signed-in");
  assert.deepEqual(calls.map((call) => call.url), ["/api/manny-pay/signup", "/api/manny-pay/login"]);
  assert.deepEqual(calls[1].body, { phone: details.mobile, pin: details.pin });
  assert.ok(calls.every((call) => call.credentials === "same-origin"));
});

test("duplicate signup is rejected without attempting login", async () => {
  let calls = 0;
  const result = await createAccount(details, async () => { calls++; return reply({ ok: false, message: "Mobile number or email already registered." }, 409); });
  assert.deepEqual(result, { status: "rejected", message: "Mobile number or email already registered." });
  assert.equal(calls, 1);
});

test("account creation succeeds even when automatic sign in fails", async () => {
  let calls = 0;
  const result = await createAccount(details, async () => ++calls === 1 ? reply({ ok: true }) : reply({ ok: false }, 503));
  assert.deepEqual(result, { status: "created" });
});

test("an uncertain signup does not report a successful account", async () => {
  const networkFailure = await createAccount(details, async () => { throw Error("network"); });
  const serverFailure = await createAccount(details, async () => reply({ ok: false }, 503));
  assert.deepEqual(networkFailure, { status: "uncertain" });
  assert.deepEqual(serverFailure, { status: "uncertain" });
});
