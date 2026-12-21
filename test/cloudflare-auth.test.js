import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyTelegramInitData } from "../cloudflare/auth.js";

const botToken = "123456:example-token-for-tests";

function createInitData(overrides = {}) {
  const fields = new Map([
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["query_id", "test-query"],
    ["user", JSON.stringify({ id: 123456789, first_name: "Test", username: "test_user" })],
    ...Object.entries(overrides)
  ]);
  const dataCheckString = [...fields.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  fields.set("hash", hash);
  return new URLSearchParams(fields).toString();
}

test("Cloudflare auth accepts valid Telegram Mini App data and rejects tampering", async () => {
  const valid = await verifyTelegramInitData(createInitData(), botToken);
  assert.deepEqual(valid, { id: "123456789", username: "test_user" });

  const tampered = new URLSearchParams(createInitData());
  const user = JSON.parse(tampered.get("user"));
  user.username = "other_user";
  tampered.set("user", JSON.stringify(user));
  assert.equal(await verifyTelegramInitData(tampered.toString(), botToken), null);
});

test("Cloudflare auth rejects expired Telegram Mini App data", async () => {
  const staleDate = String(Math.floor(Date.now() / 1000) - 86401);
  const initData = createInitData({ auth_date: staleDate });
  assert.equal(await verifyTelegramInitData(initData, botToken), null);
});
