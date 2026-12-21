const encoder = new TextEncoder();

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
  params.delete("signature");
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
      username: typeof user.username === "string" ? user.username.slice(0, 64) : null
    };
  } catch {
    return null;
  }
}
