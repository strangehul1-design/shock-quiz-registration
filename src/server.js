import "dotenv/config";
import express from "express";
import { Bot, InlineKeyboard } from "grammy";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createStore, TEAMS } from "./store.js";

const botToken = process.env.BOT_TOKEN?.trim();
const siteUrl = process.env.PUBLIC_SITE_URL?.trim();
const adminIds = new Set(
  (process.env.ADMIN_TELEGRAM_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
);

if (!botToken) throw new Error("BOT_TOKEN is required.");
if (!siteUrl || !siteUrl.startsWith("https://")) {
  throw new Error("PUBLIC_SITE_URL must be an HTTPS URL.");
}
if (adminIds.size > 2 || [...adminIds].some((id) => !/^\d+$/.test(id))) {
  throw new Error("Set no more than two numeric IDs in ADMIN_TELEGRAM_IDS.");
}
if (adminIds.size === 0) {
  console.warn("ADMIN_TELEGRAM_IDS is empty; admin commands and notifications are disabled until configured.");
}

const normalizedSiteUrl = siteUrl.endsWith("/") ? siteUrl : `${siteUrl}/`;
const databasePath = process.env.DB_PATH || "./data/registrations.db";
const store = createStore(databasePath);
const bot = new Bot(botToken);
const app = express();
const port = Number(process.env.PORT || 3000);
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);

app.disable("x-powered-by");
app.use(express.json({ limit: "16kb" }));
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (allowedOrigins.size === 0 || allowedOrigins.has(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Telegram-Init-Data");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

function isAdmin(telegramId) {
  return adminIds.has(String(telegramId));
}

function verifyTelegramInitData(initData) {
  if (typeof initData !== "string" || initData.length === 0 || initData.length > 4096) {
    return null;
  }

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  const userJson = params.get("user");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash) || !userJson) return null;
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > 86400 || authDate > Date.now() / 1000 + 60) {
    return null;
  }

  params.delete("hash");
  params.delete("signature");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const calculatedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const providedHash = Buffer.from(receivedHash, "hex");
  if (calculatedHash.length !== providedHash.length || !timingSafeEqual(calculatedHash, providedHash)) {
    return null;
  }

  try {
    const user = JSON.parse(userJson);
    if (!user.id) return null;
    return {
      id: String(user.id),
      username: typeof user.username === "string" ? user.username.slice(0, 64) : null,
      firstName: typeof user.first_name === "string" ? user.first_name.slice(0, 64) : ""
    };
  } catch {
    return null;
  }
}

function requireTelegramUser(req, res, next) {
  const user = verifyTelegramInitData(req.get("X-Telegram-Init-Data"));
  if (!user) return res.status(401).json({ error: "Откройте приложение через Telegram." });
  req.telegramUser = user;
  next();
}

function requireAdmin(req, res, next) {
  if (!isAdmin(req.telegramUser.id)) {
    return res.status(403).json({ error: "Доступ разрешён только администраторам." });
  }
  next();
}

function isValidName(value) {
  return typeof value === "string" && value.trim().length >= 2 && value.trim().length <= 80;
}

app.get("/health", (_req, res) => res.json({ ok: true }));
app.get("/api/status", (_req, res) => res.json(store.getStatus()));

app.post("/api/register", requireTelegramUser, async (req, res, next) => {
  const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim() : "";
  if (!isValidName(fullName)) {
    return res.status(400).json({ error: "Введите имя или ФИО (от 2 до 80 символов)." });
  }

  try {
    const team = store.register({
      telegramId: req.telegramUser.id,
      fullName,
      username: req.telegramUser.username
    });

    const adminMessage = [
      "🎄 Новая регистрация на квиз ШОК",
      `Участник: ${fullName}`,
      `Telegram: ${req.telegramUser.username ? `@${req.telegramUser.username}` : req.telegramUser.id}`,
      `Команда: ${team.emoji} ${team.name}`,
      `Время: ${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}`
    ].join("\n");

    const deliveries = await Promise.allSettled(
      [...adminIds].map((chatId) => bot.api.sendMessage(chatId, adminMessage))
    );
    const notificationDelivered = deliveries.some((result) => result.status === "fulfilled");
    deliveries.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error(`Telegram notification failed for admin ${[...adminIds][index]}:`, result.reason);
      }
    });

    res.status(201).json({
      team,
      status: store.getStatus(),
      notificationDelivered
    });
  } catch (error) {
    if (error.code === "ALREADY_REGISTERED") return res.status(409).json({ error: error.message });
    if (error.code === "REGISTRATION_CLOSED" || error.code === "REGISTRATION_FULL") {
      return res.status(409).json({ error: error.message });
    }
    next(error);
  }
});

app.get("/api/admin/state", requireTelegramUser, requireAdmin, (_req, res) => {
  res.json({ status: store.getStatus(), registrations: store.listRegistrations() });
});

app.post("/api/admin/settings", requireTelegramUser, requireAdmin, (req, res, next) => {
  try {
    const status = store.updateSettings({
      capacity: req.body?.capacity,
      isOpen: req.body?.isOpen === true
    });
    res.json({ status });
  } catch (error) {
    if (["INVALID_CAPACITY", "CAPACITY_BELOW_REGISTERED", "REGISTRATION_FULL"].includes(error.code)) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error("Request failed:", error);
  res.status(500).json({ error: "Внутренняя ошибка сервера. Попробуйте позже." });
});

function adminKeyboard() {
  return new InlineKeyboard().webApp("Открыть панель управления", new URL("admin.html", normalizedSiteUrl).toString());
}

function registrationKeyboard() {
  return new InlineKeyboard().webApp(
    "🎄 Открыть регистрацию",
    new URL("?view=register", normalizedSiteUrl).toString()
  );
}

bot.command("start", async (ctx) => {
  const greeting = [
    "🎄 Добро пожаловать на новогодний квиз ШОК!",
    "Нажмите кнопку ниже, чтобы зарегистрироваться и выбрать команду.",
    isAdmin(ctx.from.id) ? "Для настроек используйте /admin." : ""
  ].filter(Boolean).join("\n\n");
  await ctx.reply(greeting, { reply_markup: registrationKeyboard() });
});

bot.command("id", (ctx) => ctx.reply(`Ваш Telegram ID: ${ctx.from.id}`));

bot.command("admin", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("Команда доступна только администраторам.");
  await ctx.reply("Панель администрирования:", { reply_markup: adminKeyboard() });
});

bot.command("status", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("Команда доступна только администраторам.");
  const status = store.getStatus();
  const teams = status.teams.map((team) => `${team.emoji} ${team.name}: ${team.count}/${team.capacity}`).join("\n");
  await ctx.reply(
    `Регистрация: ${status.isOpen ? "открыта" : "закрыта"}\nУчастники: ${status.registered}/${status.capacity}\nОсталось мест: ${status.remaining}\n\n${teams}`
  );
});

bot.command("open", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("Команда доступна только администраторам.");
  try {
    const status = store.updateSettings({ capacity: store.getStatus().capacity, isOpen: true });
    await ctx.reply(`Регистрация открыта. Свободно мест: ${status.remaining}.`);
  } catch (error) {
    await ctx.reply(error.message);
  }
});

bot.command("close", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("Команда доступна только администраторам.");
  const status = store.updateSettings({ capacity: store.getStatus().capacity, isOpen: false });
  await ctx.reply(`Регистрация закрыта. Зарегистрировано: ${status.registered}/${status.capacity}.`);
});

bot.command("capacity", async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply("Команда доступна только администраторам.");
  const capacity = Number(ctx.message.text.trim().split(/\s+/)[1]);
  try {
    const status = store.updateSettings({ capacity, isOpen: store.getStatus().isOpen });
    await ctx.reply(`Лимит установлен: ${status.capacity} участников (до ${status.capacity / 4} в каждой команде).`);
  } catch (error) {
    await ctx.reply(`${error.message}\nПример: /capacity 32`);
  }
});

bot.catch((error) => console.error("Telegram bot error:", error));

const server = app.listen(port, () => {
  console.log(`Registration API listening on port ${port}`);
});

bot.start().catch((error) => {
  console.error("Telegram bot failed to start:", error);
  server.close(() => process.exit(1));
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    bot.stop();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
}
