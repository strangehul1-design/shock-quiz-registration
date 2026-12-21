const encoder = new TextEncoder();
const telegramJwksUrl = "https://oauth.telegram.org/.well-known/jwks.json";

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function safeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value)));
}

async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(message));
}

export async function hashAuthValue(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyTelegramIdToken(idToken, clientId, expectedNonce, fetcher = fetch) {
  if (typeof idToken !== "string" || idToken.length > 8192 || !clientId || !expectedNonce) return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;

  try {
    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);
    const now = Date.now() / 1000;
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
    if (claims.iss !== "https://oauth.telegram.org") return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud || "")];
    if (!audiences.includes(String(clientId))) return null;
    if (audiences.length > 1 && claims.azp !== String(clientId)) return null;
    if (!Number.isFinite(claims.exp) || claims.exp <= now) return null;
    if (!Number.isFinite(claims.iat) || claims.iat > now + 60) return null;
    if (Number.isFinite(claims.nbf) && claims.nbf > now + 60) return null;
    if (claims.nonce !== expectedNonce) return null;

    const jwksResponse = await fetcher(telegramJwksUrl, {
      cf: { cacheTtl: 3600, cacheEverything: true }
    });
    if (!jwksResponse.ok) throw new Error(`Telegram JWKS request failed with status ${jwksResponse.status}.`);
    const jwks = await jwksResponse.json();
    if (!Array.isArray(jwks.keys)) throw new Error("Telegram JWKS response has no keys.");
    const jwk = jwks.keys.find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) return null;

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      base64UrlToBytes(parts[2]),
      encoder.encode(`${parts[0]}.${parts[1]}`)
    );
    const telegramId = claims.id ?? claims.sub;
    if (!verified || !/^\d+$/.test(String(telegramId || ""))) return null;

    const phone = typeof claims.phone_number === "string" ? claims.phone_number : null;
    const phoneVerified = claims.phone_number_verified === true
      && phone !== null
      && /^\+?[1-9]\d{6,14}$/.test(phone);

    return {
      id: String(telegramId),
      username: typeof claims.preferred_username === "string"
        ? claims.preferred_username.slice(0, 64)
        : null,
      phoneNumber: phoneVerified ? phone : null,
      phoneVerified
    };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function verifyTelegramInitData(initData, botToken, now = Date.now()) {
  if (typeof initData !== "string" || !initData || initData.length > 4096 || !botToken) return null;

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash") || "";
  const authDate = Number(params.get("auth_date"));
  const userJson = params.get("user");
  if (!/^[a-f0-9]{64}$/i.test(receivedHash) || !userJson) return null;
  if (!Number.isFinite(authDate) || now / 1000 - authDate > 86400 || authDate > now / 1000 + 60) {
    return null;
  }

  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = await hmac(encoder.encode("WebAppData"), botToken);
  const calculatedHash = toHex(await hmac(secretKey, dataCheckString));
  if (!safeEqual(calculatedHash, receivedHash.toLowerCase())) return null;

  try {
    const user = JSON.parse(userJson);
    if (!user.id) return null;
    return {
      id: String(user.id),
      username: typeof user.username === "string" ? user.username.slice(0, 64) : null,
      firstName: typeof user.first_name === "string" ? user.first_name.slice(0, 64) : null,
      lastName: typeof user.last_name === "string" ? user.last_name.slice(0, 64) : null
    };
  } catch {
    return null;
  }
}
