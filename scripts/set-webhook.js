import "dotenv/config";

const botToken = process.env.BOT_TOKEN?.trim();
const apiBaseUrl = process.env.API_BASE_URL?.trim().replace(/\/+$/, "");
const webhookSecret = process.env.WEBHOOK_SECRET?.trim();

if (!botToken || !apiBaseUrl || !webhookSecret) {
  throw new Error("Set BOT_TOKEN, API_BASE_URL, and WEBHOOK_SECRET in your local .env file.");
}

if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
  throw new Error("WEBHOOK_SECRET must contain 1-256 letters, digits, underscores, or hyphens.");
}

const response = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    url: `${apiBaseUrl}/webhook`,
    secret_token: webhookSecret,
    allowed_updates: ["message"]
  })
});
const result = await response.json();

if (!response.ok || !result.ok) {
  throw new Error(`Telegram rejected setWebhook: ${result.description || response.statusText}`);
}

console.log(`Webhook configured: ${apiBaseUrl}/webhook`);
