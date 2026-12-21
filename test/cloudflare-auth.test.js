import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import { hashAuthValue, verifyTelegramIdToken, verifyTelegramInitData } from "../cloudflare/auth.js";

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
  assert.deepEqual(valid, {
    id: "123456789",
    username: "test_user",
    firstName: "Test",
    lastName: null
  });

  const tampered = new URLSearchParams(createInitData());
  const user = JSON.parse(tampered.get("user"));
  user.username = "other_user";
  tampered.set("user", JSON.stringify(user));
  assert.equal(await verifyTelegramInitData(tampered.toString(), botToken), null);
});

test("Cloudflare auth includes Telegram's signature field in the HMAC check", async () => {
  const initData = createInitData({ signature: "telegram-signature" });
  assert.deepEqual(
    await verifyTelegramInitData(initData, botToken),
    { id: "123456789", username: "test_user", firstName: "Test", lastName: null }
  );

  const tampered = new URLSearchParams(initData);
  tampered.set("signature", "changed-signature");
  assert.equal(await verifyTelegramInitData(tampered.toString(), botToken), null);
});

test("Cloudflare auth rejects expired Telegram Mini App data", async () => {
  const staleDate = String(Math.floor(Date.now() / 1000) - 86401);
  const initData = createInitData({ auth_date: staleDate });
  assert.equal(await verifyTelegramInitData(initData, botToken), null);
});

test("Cloudflare auth verifies Telegram OIDC signatures, audience, and nonce", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", kid: jwk.kid, typ: "JWT" });
  const createToken = (payload) => {
    const claims = encode(payload);
    const signingInput = `${header}.${claims}`;
    const signature = sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url");
    return `${signingInput}.${signature}`;
  };
  const payload = {
    iss: "https://oauth.telegram.org",
    aud: "client-123",
    sub: "123456789",
    id: 123456789,
    preferred_username: "test_user",
    phone_number: "+12025550123",
    phone_number_verified: true,
    nonce: "a".repeat(64),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600
  };
  const token = createToken(payload);
  const fetcher = async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });

  assert.deepEqual(
    await verifyTelegramIdToken(token, "client-123", "a".repeat(64), fetcher),
    {
      id: "123456789",
      username: "test_user",
      phoneNumber: "+12025550123",
      phoneVerified: true
    }
  );
  assert.equal(await verifyTelegramIdToken(token, "other-client", "a".repeat(64), fetcher), null);
  assert.equal(await verifyTelegramIdToken(token, "client-123", "b".repeat(64), fetcher), null);
  assert.deepEqual(
    await verifyTelegramIdToken(
      createToken({ ...payload, phone_number_verified: false }),
      "client-123",
      "a".repeat(64),
      fetcher
    ),
    { id: "123456789", username: "test_user", phoneNumber: null, phoneVerified: false }
  );

  const [, claims] = token.split(".");
  const tampered = `${header}.${claims}.${Buffer.alloc(256).toString("base64url")}`;
  assert.equal(await verifyTelegramIdToken(tampered, "client-123", "a".repeat(64), fetcher), null);
});

test("Cloudflare auth hashes values before storing authentication tokens", async () => {
  assert.equal(
    await hashAuthValue("nonce"),
    createHash("sha256").update("nonce").digest("hex")
  );
});
