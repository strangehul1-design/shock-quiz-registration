import { hashAuthValue, verifyTelegramIdToken, verifyTelegramInitData } from "./auth.js";

const teams = [
  { id: "red", name: "Красная", color: "#ff5268", emoji: "🔴" },
  { id: "blue", name: "Синяя", color: "#51a9ff", emoji: "🔵" },
  { id: "yellow", name: "Жёлтая", color: "#ffd84d", emoji: "🟡" },
  { id: "green", name: "Зелёная", color: "#54d99a", emoji: "🟢" }
];
const miniAppVersion = "age-guidance-invalid-20261221";
const teamNamesGenitive = {
  red: "Красных",
  blue: "Синих",
  yellow: "Жёлтых",
  green: "Зелёных"
};

function response(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
  });
}

function corsHeaders(request, env) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Telegram-Init-Data, X-Telegram-Bot-Api-Secret-Token",
    "Vary": "Origin"
  };
  const origin = request.headers.get("Origin");
  if (origin && origin === env.SITE_ORIGIN) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function adminIds(env) {
  const ids = [...new Set([
    ...(env.ADMIN_TELEGRAM_IDS || "").split(","),
    env.ADMIN_TELEGRAM_ID_SECOND || ""
  ].map((id) => id.trim()).filter(Boolean))];
  if (ids.some((id) => !/^\d+$/.test(id))) {
    throw new Error("Administrator Telegram IDs must contain only numeric IDs.");
  }
  return ids;
}

function isAdmin(env, telegramId) {
  return adminIds(env).includes(String(telegramId));
}

function normalizePhone(value) {
  if (value === null || value === "") return null;
  if (typeof value !== "string") {
    throw Object.assign(new Error("Укажите телефон в международном формате."), { status: 400 });
  }
  const phone = value.trim().replace(/[ ()-]/g, "");
  if (!/^\+?[1-9]\d{6,14}$/.test(phone)) {
    throw Object.assign(new Error("Укажите корректный телефон в международном формате."), { status: 400 });
  }
  return phone.startsWith("+") ? phone : `+${phone}`;
}

function contactKeyboard() {
  return {
    keyboard: [[{ text: "📱 Поделиться своим контактом", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true
  };
}

function miniAppKeyboard(siteUrl, path = "?view=register", label = "🎄 Открыть регистрацию") {
  const appUrl = new URL(path, siteUrl);
  appUrl.searchParams.set("v", miniAppVersion);
  return {
    inline_keyboard: [[{
      text: label,
      web_app: { url: appUrl.toString() }
    }]]
  };
}

export function isOwnTelegramContact(contact, telegramId) {
  return Boolean(
    contact
    && contact.user_id !== undefined
    && String(contact.user_id) === String(telegramId)
  );
}

async function telegramApi(env, method, payload) {
  if (!env.BOT_TOKEN) throw new Error("BOT_TOKEN is not configured.");
  const result = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await result.json();
  if (!result.ok || !data.ok) {
    throw new Error(`Telegram API ${method} failed: ${data.description || result.statusText}`);
  }
  return data.result;
}

async function sendMessage(env, chatId, text, replyMarkup) {
  const payload = { chat_id: chatId, text };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  await telegramApi(env, "sendMessage", payload);
}

async function requestJson(request) {
  try {
    const data = await request.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid JSON object.");
    return data;
  } catch {
    throw Object.assign(new Error("Некорректный JSON-запрос."), { status: 400 });
  }
}

async function getStatus(db) {
  const settings = await db.prepare(
    "SELECT capacity, is_open FROM settings WHERE id = 1"
  ).first();
  const result = await db.prepare(
    "SELECT team, COUNT(*) AS count FROM registrations GROUP BY team"
  ).all();
  const counts = Object.fromEntries(teams.map((team) => [team.id, 0]));
  for (const row of result.results) counts[row.team] = Number(row.count);
  const registered = Object.values(counts).reduce((sum, count) => sum + count, 0);
  return {
    capacity: Number(settings.capacity),
    isOpen: Boolean(settings.is_open),
    registered,
    remaining: Math.max(0, Number(settings.capacity) - registered),
    teams: teams.map((team) => ({
      ...team,
      count: counts[team.id],
      capacity: Number(settings.capacity) / teams.length
    }))
  };
}

async function requireAdmin(request, env) {
  const initData = request.headers.get("X-Telegram-Init-Data") || "";
  if (initData) {
    const user = await verifyTelegramInitData(initData, env.BOT_TOKEN);
    if (!user) throw Object.assign(new Error("Откройте панель через Telegram."), { status: 401 });
    if (!isAdmin(env, user.id)) {
      throw Object.assign(new Error("Доступ разрешён только администраторам."), { status: 403 });
    }
    return user;
  }

  const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.length > 256) {
    throw Object.assign(new Error("Войдите в панель через Telegram."), { status: 401 });
  }
  const session = await env.DB.prepare(`
    SELECT telegram_id AS id FROM admin_sessions
    WHERE token_hash = ? AND expires_at > unixepoch()
  `).bind(await hashAuthValue(token)).first();
  if (!session) throw Object.assign(new Error("Сеанс истёк. Войдите в панель ещё раз."), { status: 401 });
  if (!isAdmin(env, session.id)) {
    throw Object.assign(new Error("Доступ разрешён только администраторам."), { status: 403 });
  }
  return { id: String(session.id) };
}

function secureRandomIndex(max) {
  const range = 0x100000000;
  const limit = range - (range % max);
  const value = new Uint32Array(1);
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % max;
}

export function chooseTeam(status, randomIndex = secureRandomIndex) {
  const available = status.teams.filter((team) => team.count < team.capacity);
  if (available.length === 0) return null;
  const leastFilled = Math.min(...available.map((team) => team.count));
  const candidates = available.filter((team) => team.count === leastFilled);
  return candidates[randomIndex(candidates.length)];
}

async function register(db, env, user, fullName) {
  const existing = await db.prepare(
    "SELECT 1 FROM registrations WHERE telegram_id = ?"
  ).bind(user.id).first();
  if (existing) throw Object.assign(new Error("Этот Telegram-аккаунт уже зарегистрирован."), { status: 409 });

  for (let attempt = 0; attempt < teams.length; attempt += 1) {
    const status = await getStatus(db);
    if (!status.isOpen) throw Object.assign(new Error("Регистрация сейчас закрыта."), { status: 409 });
    if (status.remaining < 1) throw Object.assign(new Error("Свободных мест больше нет."), { status: 409 });

    const team = chooseTeam(status);
    if (!team) throw Object.assign(new Error("Свободных мест больше нет."), { status: 409 });

    try {
      await db.prepare(`
        INSERT INTO registrations (
          telegram_id, full_name, username, phone_number, phone_verified, team, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      `).bind(user.id, fullName, user.username, user.phoneNumber, 1, team.id).run();
    } catch (error) {
      const message = String(error.message || error);
      if (message.includes("PHONE_ALREADY_REGISTERED")) {
        throw Object.assign(new Error("Этот номер уже использован для другой регистрации."), { status: 409 });
      }
      if (message.includes("ALREADY_REGISTERED") || message.includes("UNIQUE constraint failed")) {
        throw Object.assign(new Error("Этот Telegram-аккаунт уже зарегистрирован."), { status: 409 });
      }
      if (message.includes("REGISTRATION_CLOSED")) {
        throw Object.assign(new Error("Регистрация сейчас закрыта."), { status: 409 });
      }
      if (message.includes("REGISTRATION_FULL")) {
        throw Object.assign(new Error("Свободных мест больше нет."), { status: 409 });
      }
      if (message.includes("TEAM_FULL")) continue;
      throw error;
    }

    const username = user.username ? `@${user.username}` : "нет username";
    const note = [
      "🎄 Новая регистрация на квиз ШОК",
      `Участник: ${fullName}`,
      `Telegram: ${username}`,
      `Telegram ID: ${user.id}`,
      `Телефон: ${user.phoneNumber}`,
      `Команда: ${team.emoji} ${team.name}`,
      `Время: ${new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}`
    ].join("\n");
    const telegramProfileUrl = user.username
      ? `https://t.me/${encodeURIComponent(user.username)}`
      : `tg://user?id=${encodeURIComponent(user.id)}`;
    const deliveries = await Promise.allSettled(
      adminIds(env).map((adminId) => telegramApi(env, "sendMessage", {
        chat_id: adminId,
        text: note,
        reply_markup: {
          inline_keyboard: [[{ text: "Открыть профиль Telegram", url: telegramProfileUrl }]]
        }
      }))
    );
    deliveries.forEach((delivery) => {
      if (delivery.status === "rejected") {
        console.error(JSON.stringify({
          message: "Telegram registration notification failed",
          error: String(delivery.reason)
        }));
      }
    });

    return {
      team,
      adminNotificationDelivered: deliveries.some((delivery) => delivery.status === "fulfilled"),
      status: await getStatus(db)
    };
  }

  throw Object.assign(new Error("Команды только что заполнились. Попробуйте ещё раз."), { status: 409 });
}

export async function handleBotUpdate(env, update) {
  const message = update.message;
  if (!message || message.chat?.type !== "private") return;
  const chatId = message.chat.id;
  const telegramId = String(message.from.id);
  const siteUrl = env.SITE_URL.endsWith("/") ? env.SITE_URL : `${env.SITE_URL}/`;

  if (message.contact) {
    if (!isOwnTelegramContact(message.contact, telegramId)) {
      await sendMessage(
        env,
        chatId,
        "Пожалуйста, отправьте именно свой контакт кнопкой ниже.",
        contactKeyboard()
      );
      return;
    }

    const phoneNumber = normalizePhone(message.contact.phone_number);
    const registered = await env.DB.prepare(
      "SELECT team FROM registrations WHERE telegram_id = ?"
    ).bind(telegramId).first();
    if (registered) {
      await sendMessage(env, chatId, "Вы уже зарегистрированы. Повторно участвовать нельзя.");
      return;
    }

    try {
      await env.DB.prepare(`
        INSERT INTO verified_contacts (telegram_id, phone_number, verified_at)
        VALUES (?, ?, unixepoch())
        ON CONFLICT(telegram_id) DO UPDATE SET
          phone_number = excluded.phone_number,
          verified_at = excluded.verified_at
      `).bind(telegramId, phoneNumber).run();
    } catch (error) {
      const message = String(error.message || error);
      if (message.includes("UNIQUE constraint failed") || message.includes("PHONE_ALREADY_REGISTERED")) {
        await sendMessage(
          env,
          chatId,
          "Этот номер уже использован для другой регистрации. Если это ошибка, свяжитесь с организатором."
        );
        return;
      }
      throw error;
    }

    await sendMessage(env, chatId, "✅ Контакт подтверждён.", { remove_keyboard: true });
    await sendMessage(
      env,
      chatId,
      "Теперь укажи имя на сайте и поймай свою команду.",
      miniAppKeyboard(siteUrl)
    );
    return;
  }

  if (!message.text) return;
  const match = message.text.trim().match(/^(\/[A-Za-z]+)(?:@[A-Za-z0-9_]+)?(?:\s+(.*))?$/s);
  if (!match) return;

  const command = match[1].toLowerCase();
  const argument = (match[2] || "").trim();

  if (command === "/start") {
    const verifiedContact = await env.DB.prepare(
      "SELECT 1 FROM verified_contacts WHERE telegram_id = ?"
    ).bind(telegramId).first();
    if (verifiedContact) {
      await sendMessage(
        env,
        chatId,
        "✅ Ваш контакт уже подтверждён. Откройте приложение, чтобы зарегистрироваться.",
        miniAppKeyboard(siteUrl)
      );
    } else {
      await sendMessage(
        env,
        chatId,
        "🎄 Добро пожаловать на новогодний квиз ШОК!\nЧтобы подтвердить, что Telegram-аккаунт ваш, поделитесь своим контактом. Пароль и переписки бот не получает.",
        contactKeyboard()
      );
    }
    return;
  }
  if (command === "/id") {
    await sendMessage(env, chatId, `Ваш Telegram ID: ${telegramId}`);
    return;
  }

  const adminCommands = ["/admin", "/status", "/open", "/close", "/capacity"];
  if (adminCommands.includes(command)) {
    let authorized;
    try {
      authorized = isAdmin(env, telegramId);
    } catch (error) {
      console.error(JSON.stringify({
        message: "Telegram admin authorization configuration failed",
        error: error instanceof Error ? error.message : String(error)
      }));
      await sendMessage(
        env,
        chatId,
        "Не удалось проверить права администратора. Организатору нужно проверить настройки списка Telegram ID."
      );
      return;
    }
    if (!authorized) {
      await sendMessage(env, chatId, "Команда доступна только администраторам.");
      return;
    }
  }

  if (command === "/admin") {
    await sendMessage(
      env,
      chatId,
      "Панель администрирования:",
      miniAppKeyboard(siteUrl, "admin.html", "Открыть панель управления")
    );
    return;
  }
  if (command === "/status") {
    const status = await getStatus(env.DB);
    const lines = status.teams.map((team) => `${team.emoji} ${team.name}: ${team.count}/${team.capacity}`);
    await sendMessage(env, chatId,
      `Регистрация: ${status.isOpen ? "открыта" : "закрыта"}\nУчастники: ${status.registered}/${status.capacity}\nОсталось мест: ${status.remaining}\n\n${lines.join("\n")}`
    );
    return;
  }

  if (command === "/open" || command === "/close") {
    const current = await getStatus(env.DB);
    try {
      await env.DB.prepare(
        "UPDATE settings SET capacity = ?, is_open = ? WHERE id = 1"
      ).bind(current.capacity, command === "/open" ? 1 : 0).run();
      const status = await getStatus(env.DB);
      await sendMessage(env, chatId, status.isOpen
        ? `Регистрация открыта. Свободно мест: ${status.remaining}.`
        : `Регистрация закрыта. Зарегистрировано: ${status.registered}/${status.capacity}.`
      );
    } catch (error) {
      await sendMessage(env, chatId, userFriendlySettingsError(error));
    }
    return;
  }
  if (command === "/capacity") {
    const capacity = Number(argument);
    if (!Number.isInteger(capacity)) {
      await sendMessage(env, chatId, "Укажите лимит, кратный 4.\nПример: /capacity 32");
      return;
    }
    const current = await getStatus(env.DB);
    try {
      await env.DB.prepare(
        "UPDATE settings SET capacity = ?, is_open = ? WHERE id = 1"
      ).bind(capacity, current.isOpen ? 1 : 0).run();
      await sendMessage(env, chatId, `Лимит установлен: ${capacity} участников (до ${capacity / 4} в каждой команде).`);
    } catch (error) {
      await sendMessage(env, chatId, userFriendlySettingsError(error));
    }
  }
}

function userFriendlySettingsError(error) {
  const message = String(error.message || error);
  if (message.includes("INVALID_CAPACITY")) return "Количество мест должно быть кратно 4 и не меньше 4.";
  if (message.includes("CAPACITY_BELOW_REGISTERED")) {
    return "Нельзя уменьшить лимит ниже уже зарегистрированных участников и распределённых мест.";
  }
  if (message.includes("REGISTRATION_FULL")) {
    return "Все места уже заняты. Увеличьте лимит, чтобы открыть регистрацию.";
  }
  if (message.includes("TEAM_FULL")) return "Эта команда уже достигла лимита. Выберите другую команду.";
  return "Не удалось изменить настройки. Проверьте конфигурацию сервера.";
}

async function route(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/health" && request.method === "GET") return response({ ok: true }, 200, {});
  if (url.pathname === "/api/status" && request.method === "GET") {
    return response(await getStatus(env.DB), 200, {});
  }

  if (url.pathname === "/api/auth/nonce" && request.method === "POST") {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const nonceHash = await hashAuthValue(nonce);
    await env.DB.prepare("DELETE FROM auth_nonces WHERE expires_at <= unixepoch()").run();
    await env.DB.prepare(
      "INSERT INTO auth_nonces (nonce_hash, expires_at) VALUES (?, unixepoch() + 600)"
    ).bind(nonceHash).run();
    return response({ nonce }, 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/api/register" && request.method === "POST") {
    const input = await requestJson(request);
    const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
    if ([...fullName].length < 2 || [...fullName].length > 80) {
      throw Object.assign(new Error("Введите имя или ФИО (от 2 до 80 символов)."), { status: 400 });
    }
    const age = input.age;
    if (typeof age !== "number" || !Number.isFinite(age)) {
      throw Object.assign(new Error("Укажите возраст целым числом."), { status: 400 });
    }
    const user = await verifyTelegramInitData(
      request.headers.get("X-Telegram-Init-Data") || "",
      env.BOT_TOKEN
    );
    if (!user) throw Object.assign(new Error("Откройте регистрацию через Telegram."), { status: 401 });
    const verifiedContact = await env.DB.prepare(
      "SELECT phone_number AS phoneNumber FROM verified_contacts WHERE telegram_id = ?"
    ).bind(user.id).first();
    if (!verifiedContact) {
      throw Object.assign(new Error("Сначала подтвердите свой контакт в чате с ботом."), { status: 403 });
    }
    user.phoneNumber = verifiedContact.phoneNumber;
    if (!Number.isInteger(age) || age < 14 || age > 17) {
      const existing = await env.DB.prepare(
        "SELECT 1 FROM registrations WHERE telegram_id = ?"
      ).bind(user.id).first();
      if (existing) throw Object.assign(new Error("Этот Telegram-аккаунт уже зарегистрирован."), { status: 409 });

      const eligibilityMessage = "К участию в квизе допускаются участники от 14 до 17 лет включительно. Если ты указал возраст по ошибке, исправь его и отправь заявку ещё раз.";
      const accountName = user.username ? `@${user.username}` : "не указан";
      const accountDisplayName = [user.firstName, user.lastName]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .slice(0, 129) || "не указано";
      const adminMessage = [
        "⚠️ Попытка регистрации: возраст вне допустимого диапазона",
        `Имя в заявке: ${fullName}`,
        `Указанный возраст: ${age}`,
        `Имя аккаунта Telegram: ${accountDisplayName}`,
        `Telegram-аккаунт: ${accountName}`,
        `Telegram ID: ${user.id}`,
        `Контакт: ${user.phoneNumber}`
      ].join("\n");
      const telegramProfileUrl = user.username
        ? `https://t.me/${encodeURIComponent(user.username)}`
        : `tg://user?id=${encodeURIComponent(user.id)}`;
      const recipients = adminIds(env);
      const deliveries = await Promise.allSettled(
        recipients.map((adminId) => telegramApi(env, "sendMessage", {
          chat_id: adminId,
          text: adminMessage,
          reply_markup: {
            inline_keyboard: [[{ text: "Открыть профиль Telegram", url: telegramProfileUrl }]]
          }
        }))
      );
      let adminNotificationDelivered = false;
      deliveries.forEach((delivery) => {
        if (delivery.status === "fulfilled") {
          adminNotificationDelivered = true;
        } else {
          console.error(JSON.stringify({
            message: "Telegram age eligibility notification failed",
            error: String(delivery.reason)
          }));
        }
      });
      if (recipients.length === 0) {
        console.error(JSON.stringify({
          message: "Telegram age eligibility notification failed",
          error: "No administrator Telegram IDs are configured."
        }));
      }
      return response({
        error: eligibilityMessage,
        adminNotificationDelivered
      }, 422, {});
    }
    const registration = await register(env.DB, env, user, fullName);
    return response(registration, 201, {});
  }

  if (url.pathname === "/api/register/complete" && request.method === "POST") {
    const user = await verifyTelegramInitData(
      request.headers.get("X-Telegram-Init-Data") || "",
      env.BOT_TOKEN
    );
    if (!user) throw Object.assign(new Error("Откройте регистрацию через Telegram."), { status: 401 });
    const registration = await env.DB.prepare(`
      SELECT full_name AS fullName, team, participant_notified_at AS participantNotifiedAt
      FROM registrations WHERE telegram_id = ?
    `).bind(user.id).first();
    if (!registration) {
      throw Object.assign(new Error("Регистрация не найдена."), { status: 404 });
    }
    if (registration.participantNotifiedAt) {
      return response({ notificationDelivered: true, alreadyNotified: true }, 200, {});
    }

    const claimed = await env.DB.prepare(`
      UPDATE registrations SET participant_notified_at = unixepoch()
      WHERE telegram_id = ? AND participant_notified_at IS NULL
      RETURNING participant_notified_at AS participantNotifiedAt
    `).bind(user.id).first();
    if (!claimed) {
      return response({ notificationDelivered: true, alreadyNotified: true }, 200, {});
    }

    try {
      await telegramApi(env, "sendMessage", {
        chat_id: user.id,
        text: `🎉 Регистрация подтверждена!\nТы в команде ${teamNamesGenitive[registration.team]}.\nДо встречи на квизе, ${registration.fullName}!`
      });
      return response({ notificationDelivered: true }, 200, {});
    } catch (error) {
      await env.DB.prepare(
        "UPDATE registrations SET participant_notified_at = NULL WHERE telegram_id = ?"
      ).bind(user.id).run();
      console.error(JSON.stringify({
        message: "Telegram participant registration notification failed",
        error: String(error)
      }));
      return response({ notificationDelivered: false }, 200, {});
    }
  }

  if (url.pathname === "/api/admin/session" && request.method === "POST") {
    const input = await requestJson(request);
    if (typeof input.nonce !== "string" || !/^[a-f0-9]{64}$/.test(input.nonce)) {
      throw Object.assign(new Error("Проверка Telegram устарела. Войдите ещё раз."), { status: 401 });
    }
    const user = await verifyTelegramIdToken(
      input.idToken,
      env.TELEGRAM_CLIENT_ID,
      input.nonce
    );
    if (!user) throw Object.assign(new Error("Не удалось подтвердить Telegram-аккаунт."), { status: 401 });
    if (!isAdmin(env, user.id)) {
      throw Object.assign(new Error("Доступ разрешён только администраторам."), { status: 403 });
    }
    const nonceResult = await env.DB.prepare(
      "DELETE FROM auth_nonces WHERE nonce_hash = ? AND expires_at > unixepoch()"
    ).bind(await hashAuthValue(input.nonce)).run();
    if (nonceResult.meta.changes !== 1) {
      throw Object.assign(new Error("Проверка Telegram истекла или уже использована. Войдите ещё раз."), { status: 401 });
    }

    const sessionToken = Array.from(crypto.getRandomValues(new Uint8Array(32)))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    await env.DB.prepare("DELETE FROM admin_sessions WHERE expires_at <= unixepoch()").run();
    await env.DB.prepare(`
      INSERT INTO admin_sessions (token_hash, telegram_id, expires_at)
      VALUES (?, ?, unixepoch() + 28800)
    `).bind(await hashAuthValue(sessionToken), user.id).run();
    return response({ token: sessionToken, expiresIn: 28800 }, 200, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/api/admin/state" && request.method === "GET") {
    await requireAdmin(request, env);
    const rows = await env.DB.prepare(`
      SELECT
        telegram_id AS telegramId,
        full_name AS fullName,
        username,
        phone_number AS phoneNumber,
        phone_verified AS phoneVerified,
        team,
        created_at AS createdAt
      FROM registrations ORDER BY created_at DESC
    `).all();
    return response({ status: await getStatus(env.DB), registrations: rows.results }, 200, {});
  }

  const registrationMatch = url.pathname.match(/^\/api\/admin\/registrations\/(\d+)$/);
  if (registrationMatch && request.method === "PATCH") {
    await requireAdmin(request, env);
    const input = await requestJson(request);
    const fullName = typeof input.fullName === "string" ? input.fullName.trim() : "";
    const username = typeof input.username === "string" ? input.username.trim().replace(/^@/, "") : "";
    const team = teams.find((candidate) => candidate.id === input.team);
    if ([...fullName].length < 2 || [...fullName].length > 80) {
      throw Object.assign(new Error("Имя должно содержать от 2 до 80 символов."), { status: 400 });
    }
    if (username && !/^[A-Za-z0-9_]{5,32}$/.test(username)) {
      throw Object.assign(new Error("Проверьте username Telegram (5–32 символа, латиница, цифры и _)."), { status: 400 });
    }
    if (!team) throw Object.assign(new Error("Выберите одну из четырёх команд."), { status: 400 });
    const phoneNumber = normalizePhone(input.phoneNumber);
    const currentRegistration = await env.DB.prepare(
      "SELECT team, full_name AS fullName FROM registrations WHERE telegram_id = ?"
    ).bind(registrationMatch[1]).first();
    if (!currentRegistration) throw Object.assign(new Error("Участник не найден."), { status: 404 });
    const teamChanged = currentRegistration.team !== team.id;
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (teamChanged && (reason.length < 2 || reason.length > 500)) {
      throw Object.assign(new Error("Укажите причину смены команды (от 2 до 500 символов)."), { status: 400 });
    }

    try {
      const result = await env.DB.prepare(`
        UPDATE registrations
        SET full_name = ?, username = ?, team = ?, phone_verified =
          CASE WHEN phone_number IS NOT ? THEN 0 ELSE phone_verified END,
          phone_number = ?
        WHERE telegram_id = ?
      `).bind(
        fullName,
        username || null,
        team.id,
        phoneNumber,
        phoneNumber,
        registrationMatch[1]
      ).run();
      if (result.meta.changes !== 1) {
        throw Object.assign(new Error("Участник не найден."), { status: 404 });
      }
    } catch (error) {
      if (error.status) throw error;
      const message = String(error.message || error);
      if (message.includes("TEAM_FULL")) {
        throw Object.assign(new Error(userFriendlySettingsError(error)), { status: 409 });
      }
      throw error;
    }
    let notificationDelivered = true;
    if (teamChanged) {
      try {
        await telegramApi(env, "sendMessage", {
          chat_id: registrationMatch[1],
          text: `📢 Твоя команда на квизе ШОК изменена: ${teamNamesGenitive[team.id]}.\nПричина: ${reason}`
        });
      } catch (error) {
        notificationDelivered = false;
        console.error(JSON.stringify({
          message: "Telegram participant team-change notification failed",
          error: String(error)
        }));
      }
    }
    return response({ status: await getStatus(env.DB), notificationDelivered }, 200, {});
  }

  if (registrationMatch && request.method === "DELETE") {
    await requireAdmin(request, env);
    const input = await requestJson(request);
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length < 2 || reason.length > 500) {
      throw Object.assign(new Error("Укажите причину удаления (от 2 до 500 символов)."), { status: 400 });
    }
    const registration = await env.DB.prepare(
      "SELECT full_name AS fullName, team FROM registrations WHERE telegram_id = ?"
    ).bind(registrationMatch[1]).first();
    if (!registration) throw Object.assign(new Error("Участник не найден."), { status: 404 });
    const result = await env.DB.prepare(
      "DELETE FROM registrations WHERE telegram_id = ?"
    ).bind(registrationMatch[1]).run();
    if (result.meta.changes !== 1) {
      throw Object.assign(new Error("Участник не найден."), { status: 404 });
    }
    let notificationDelivered = true;
    try {
      await telegramApi(env, "sendMessage", {
        chat_id: registrationMatch[1],
        text: `Регистрация на квиз ШОК отменена.\nПричина: ${reason}`
      });
    } catch (error) {
      notificationDelivered = false;
      console.error(JSON.stringify({
        message: "Telegram participant removal notification failed",
        error: String(error)
      }));
    }
    return response({ status: await getStatus(env.DB), notificationDelivered }, 200, {});
  }

  if (url.pathname === "/api/admin/settings" && request.method === "POST") {
    await requireAdmin(request, env);
    const input = await requestJson(request);
    if (!Number.isInteger(input.capacity) || typeof input.isOpen !== "boolean") {
      throw Object.assign(new Error("Некорректные настройки регистрации."), { status: 400 });
    }
    try {
      await env.DB.prepare(
        "UPDATE settings SET capacity = ?, is_open = ? WHERE id = 1"
      ).bind(input.capacity, input.isOpen ? 1 : 0).run();
    } catch (error) {
      throw Object.assign(new Error(userFriendlySettingsError(error)), { status: 400 });
    }
    return response({ status: await getStatus(env.DB) }, 200, {});
  }

  if (url.pathname === "/webhook" && request.method === "POST") {
    const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!env.WEBHOOK_SECRET || !constantTimeEqual(secret, env.WEBHOOK_SECRET)) {
      return new Response("Forbidden", { status: 403 });
    }
    const update = await request.json();
    await handleBotUpdate(env, update);
    return new Response("ok");
  }

  return response({ error: "Маршрут не найден." }, 404, {});
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });

    try {
      const result = await route(request, env);
      const responseHeaders = new Headers(result.headers);
      for (const [key, value] of Object.entries(headers)) responseHeaders.set(key, value);
      return new Response(result.body, { status: result.status, headers: responseHeaders });
    } catch (error) {
      console.error(JSON.stringify({
        message: "SHOCK Worker request failed",
        error: error instanceof Error ? error.message : String(error)
      }));
      return response(
        { error: error.message || "Внутренняя ошибка сервера. Попробуйте позже." },
        error.status || 500,
        headers
      );
    }
  }
};
