import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { chooseTeam, handleBotUpdate, isOwnTelegramContact } from "../cloudflare/worker.js";

const botToken = "123456:example-token-for-tests";

function createInitData(user = { id: 123456789, first_name: "Test" }) {
  const fields = new Map([
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["query_id", "worker-test"],
    ["user", JSON.stringify(user)]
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

test("Telegram contact verification only accepts the sender's own contact", () => {
  assert.equal(isOwnTelegramContact({ user_id: 123, phone_number: "+12025550123" }, "123"), true);
  assert.equal(isOwnTelegramContact({ user_id: 456, phone_number: "+12025550123" }, "123"), false);
  assert.equal(isOwnTelegramContact({ phone_number: "+12025550123" }, "123"), false);
});

test("Bot asks for the sender's own contact instead of accepting someone else's", async () => {
  const originalFetch = globalThis.fetch;
  const telegramRequests = [];
  let databaseCalls = 0;
  globalThis.fetch = async (url, options) => {
    telegramRequests.push({ url, payload: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };

  try {
    await handleBotUpdate({
      BOT_TOKEN: botToken,
      SITE_URL: "https://strangehul1-design.github.io/shock-quiz-registration/",
      DB: {
        prepare() {
          databaseCalls += 1;
          throw new Error("A foreign contact must not be stored.");
        }
      }
    }, {
      message: {
        chat: { id: 123456789, type: "private" },
        from: { id: 123456789 },
        contact: { user_id: 987654321, phone_number: "+12025550123" }
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(databaseCalls, 0);
  assert.match(telegramRequests[0].payload.text, /свой контакт/i);
  assert.equal(
    telegramRequests[0].payload.reply_markup.keyboard[0][0].request_contact,
    true
  );
});

test("Bot stores the sender's own contact before presenting the Mini App", async () => {
  const originalFetch = globalThis.fetch;
  const telegramRequests = [];
  let storedContact;
  globalThis.fetch = async (url, options) => {
    telegramRequests.push({ url, payload: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };

  try {
    await handleBotUpdate({
      BOT_TOKEN: botToken,
      SITE_URL: "https://strangehul1-design.github.io/shock-quiz-registration/",
      DB: {
        prepare(query) {
          if (query.includes("SELECT team FROM registrations")) {
            return { bind: () => ({ first: async () => null }) };
          }
          assert.match(query, /INSERT INTO verified_contacts/);
          return {
            bind: (...values) => ({
              run: async () => {
                storedContact = values;
                return {};
              }
            })
          };
        }
      }
    }, {
      message: {
        chat: { id: 123456789, type: "private" },
        from: { id: 123456789 },
        contact: { user_id: 123456789, phone_number: "12025550123" }
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(storedContact, ["123456789", "+12025550123"]);
  assert.deepEqual(
    telegramRequests[1].payload.reply_markup.inline_keyboard[0][0].web_app,
    { url: "https://strangehul1-design.github.io/shock-quiz-registration/?view=register&v=age-guidance-invalid-20261221" }
  );
});

test("Additional Telegram admin ID can access the admin panel", async () => {
  const response = await worker.fetch(new Request("https://api.example.test/api/admin/state", {
    headers: {
      "X-Telegram-Init-Data": createInitData(),
      Origin: "https://strangehul1-design.github.io"
    }
  }), {
    BOT_TOKEN: botToken,
    ADMIN_TELEGRAM_IDS: "111111111,222222222",
    ADMIN_TELEGRAM_ID_SECOND: "123456789",
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        if (query.includes("FROM registrations ORDER BY created_at DESC")) {
          return { all: async () => ({ results: [] }) };
        }
        if (query.includes("SELECT capacity, is_open FROM settings")) {
          return { first: async () => ({ capacity: 32, is_open: 1 }) };
        }
        if (query.includes("SELECT team, COUNT(*) AS count FROM registrations")) {
          return { all: async () => ({ results: [] }) };
        }
        throw new Error(`Unexpected database query: ${query}`);
      }
    }
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: {
      capacity: 32,
      isOpen: true,
      registered: 0,
      remaining: 32,
      teams: [
        { id: "red", name: "Красная", color: "#ff5268", emoji: "🔴", count: 0, capacity: 8 },
        { id: "blue", name: "Синяя", color: "#51a9ff", emoji: "🔵", count: 0, capacity: 8 },
        { id: "yellow", name: "Жёлтая", color: "#ffd84d", emoji: "🟡", count: 0, capacity: 8 },
        { id: "green", name: "Зелёная", color: "#54d99a", emoji: "🟢", count: 0, capacity: 8 }
      ]
    },
    registrations: []
  });
});

test("Bot explains invalid admin ID configuration instead of silently ignoring /admin", async () => {
  const originalFetch = globalThis.fetch;
  const telegramMessages = [];
  globalThis.fetch = async (url, options) => {
    telegramMessages.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };

  try {
    await handleBotUpdate({
      BOT_TOKEN: botToken,
      ADMIN_TELEGRAM_IDS: "not-a-numeric-id",
      SITE_URL: "https://strangehul1-design.github.io/shock-quiz-registration/"
    }, {
      message: {
        chat: { id: 123456789, type: "private" },
        from: { id: 123456789 },
        text: "/admin"
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(telegramMessages.length, 1);
  assert.match(telegramMessages[0].text, /не удалось проверить права администратора/i);
});

test("Cloudflare registration requires a previously verified Telegram contact", async () => {
  const request = new Request("https://api.example.test/api/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": createInitData(),
      Origin: "https://strangehul1-design.github.io"
    },
    body: JSON.stringify({ fullName: "Test User", age: 15 })
  });
  const response = await worker.fetch(request, {
    BOT_TOKEN: botToken,
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        assert.match(query, /FROM verified_contacts/);
        return {
          bind() {
            return { first: async () => null };
          }
        };
      }
    }
  });

  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /подтвердите свой контакт/i);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://strangehul1-design.github.io");
});

test("Registration rejects an ineligible age and notifies admins without storing the attempt", async () => {
  const originalFetch = globalThis.fetch;
  const telegramMessages = [];
  let registrationInserted = false;
  globalThis.fetch = async (url, options) => {
    telegramMessages.push({ url, payload: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  const env = {
    BOT_TOKEN: botToken,
    ADMIN_TELEGRAM_IDS: "987654321",
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        if (query.includes("FROM verified_contacts")) {
          return { bind: () => ({ first: async () => ({ phoneNumber: "+12025550123" }) }) };
        }
        if (query.includes("SELECT 1 FROM registrations")) {
          return { bind: () => ({ first: async () => null }) };
        }
        if (query.includes("INSERT INTO registrations")) {
          registrationInserted = true;
          throw new Error("An ineligible age must not be registered.");
        }
        throw new Error(`Unexpected database query: ${query}`);
      }
    }
  };

  try {
    for (const age of [13, 18]) {
      const response = await worker.fetch(new Request("https://api.example.test/api/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Init-Data": createInitData({
            id: 123456789,
            first_name: "Test",
            username: "test_account"
          }),
          Origin: env.SITE_ORIGIN
        },
        body: JSON.stringify({ fullName: "Test Person", age })
      }), env);

      assert.equal(response.status, 422);
      const data = await response.json();
      assert.match(data.error, /от 14 до 17 лет включительно/i);
      assert.equal(data.adminNotificationDelivered, true);
      assert.equal(registrationInserted, false);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(telegramMessages.length, 2);
  assert.equal(telegramMessages[0].payload.chat_id, "987654321");
  assert.match(telegramMessages[0].payload.text, /Имя в заявке: Test Person/);
  assert.match(telegramMessages[0].payload.text, /Указанный возраст: 13/);
  assert.match(telegramMessages[0].payload.text, /Имя аккаунта Telegram: Test/);
  assert.match(telegramMessages[0].payload.text, /Telegram-аккаунт: @test_account/);
  assert.match(telegramMessages[0].payload.text, /Контакт: \+12025550123/);
  assert.match(telegramMessages[1].payload.text, /Указанный возраст: 18/);
  assert.equal(
    telegramMessages[0].payload.reply_markup.inline_keyboard[0][0].url,
    "https://t.me/test_account"
  );
});

test("Registration accepts both age boundaries", async () => {
  const originalFetch = globalThis.fetch;
  const telegramMessages = [];
  const registrations = [];
  globalThis.fetch = async (url, options) => {
    telegramMessages.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  const env = {
    BOT_TOKEN: botToken,
    ADMIN_TELEGRAM_IDS: "987654321",
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        if (query.includes("FROM verified_contacts")) {
          return { bind: () => ({ first: async () => ({ phoneNumber: "+12025550123" }) }) };
        }
        if (query.includes("SELECT 1 FROM registrations")) {
          return { bind: () => ({ first: async () => null }) };
        }
        if (query.includes("SELECT capacity, is_open FROM settings")) {
          return { first: async () => ({ capacity: 32, is_open: 1 }) };
        }
        if (query.includes("SELECT team, COUNT(*) AS count FROM registrations")) {
          return { all: async () => ({ results: [] }) };
        }
        if (query.includes("INSERT INTO registrations")) {
          return {
            bind: (...values) => ({
              run: async () => {
                registrations.push(values);
                return {};
              }
            })
          };
        }
        throw new Error(`Unexpected database query: ${query}`);
      }
    }
  };

  try {
    for (const age of [14, 17]) {
      const response = await worker.fetch(new Request("https://api.example.test/api/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Init-Data": createInitData(),
          Origin: env.SITE_ORIGIN
        },
        body: JSON.stringify({ fullName: "Test User", age })
      }), env);

      assert.equal(response.status, 201);
      const { team } = await response.json();
      assert.ok(["red", "blue", "yellow", "green"].includes(team.id));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(registrations.length, 2);
  assert.equal(telegramMessages.length, 2);
  assert.ok(telegramMessages.every((message) => message.text.includes("Новая регистрация")));
});

test("Registration completion notifies the participant of the assigned team once", async () => {
  const originalFetch = globalThis.fetch;
  const telegramMessages = [];
  let notifiedAt = null;
  globalThis.fetch = async (url, options) => {
    telegramMessages.push({ url, payload: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  const env = {
    BOT_TOKEN: botToken,
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        if (query.includes("SELECT full_name AS fullName, team, participant_notified_at")) {
          return {
            bind: () => ({
              first: async () => ({
                fullName: "Test User",
                team: "red",
                participantNotifiedAt: notifiedAt
              })
            })
          };
        }
        assert.match(query, /UPDATE registrations SET participant_notified_at = unixepoch\(\)/);
        return {
          bind: () => ({
            first: async () => {
              notifiedAt = 1;
              return { participantNotifiedAt: notifiedAt };
            }
          })
        };
      }
    }
  };

  try {
    const makeRequest = () => new Request("https://api.example.test/api/register/complete", {
      method: "POST",
      headers: {
        "X-Telegram-Init-Data": createInitData(),
        Origin: env.SITE_ORIGIN
      }
    });
    const first = await worker.fetch(makeRequest(), env);
    const second = await worker.fetch(makeRequest(), env);

    assert.deepEqual(await first.json(), { notificationDelivered: true });
    assert.deepEqual(await second.json(), { notificationDelivered: true, alreadyNotified: true });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(telegramMessages.length, 1);
  assert.equal(telegramMessages[0].payload.chat_id, "123456789");
  assert.match(telegramMessages[0].payload.text, /Ты в команде Красных/);
});

test("Admin team changes and removals notify participants with the supplied reason", async () => {
  const originalFetch = globalThis.fetch;
  const telegramMessages = [];
  let registration = { fullName: "Test User", team: "red", exists: true };
  globalThis.fetch = async (url, options) => {
    telegramMessages.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
  };
  const env = {
    BOT_TOKEN: botToken,
    ADMIN_TELEGRAM_IDS: "123456789",
    SITE_ORIGIN: "https://strangehul1-design.github.io",
    DB: {
      prepare(query) {
        if (query.includes("SELECT team, full_name AS fullName FROM registrations")) {
          return { bind: () => ({ first: async () => registration.exists ? registration : null }) };
        }
        if (query.includes("SELECT full_name AS fullName, team FROM registrations")) {
          return { bind: () => ({ first: async () => registration.exists ? registration : null }) };
        }
        if (/UPDATE registrations\s+SET full_name/.test(query)) {
          return {
            bind: (fullName, username, team) => ({
              run: async () => {
                registration.fullName = fullName;
                registration.team = team;
                return { meta: { changes: 1 } };
              }
            })
          };
        }
        if (query.includes("DELETE FROM registrations")) {
          return { bind: () => ({ run: async () => { registration.exists = false; return { meta: { changes: 1 } }; } }) };
        }
        if (query.includes("SELECT capacity, is_open FROM settings")) {
          return { first: async () => ({ capacity: 32, is_open: 1 }) };
        }
        if (query.includes("SELECT team, COUNT(*) AS count FROM registrations")) {
          return { all: async () => ({ results: registration.exists ? [{ team: registration.team, count: 1 }] : [] }) };
        }
        throw new Error(`Unexpected database query: ${query}`);
      }
    }
  };

  try {
    const headers = {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": createInitData(),
      Origin: env.SITE_ORIGIN
    };
    const changeResponse = await worker.fetch(new Request(
      "https://api.example.test/api/admin/registrations/123456789",
      {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          fullName: "Test User",
          username: "",
          team: "blue",
          phoneNumber: "",
          reason: "Баланс команд"
        })
      }
    ), env);
    const deleteResponse = await worker.fetch(new Request(
      "https://api.example.test/api/admin/registrations/123456789",
      {
        method: "DELETE",
        headers,
        body: JSON.stringify({ reason: "Участник попросил удалить запись" })
      }
    ), env);

    assert.equal(changeResponse.status, 200);
    assert.equal((await changeResponse.json()).notificationDelivered, true);
    assert.equal(deleteResponse.status, 200);
    assert.equal((await deleteResponse.json()).notificationDelivered, true);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(telegramMessages.length, 2);
  assert.match(telegramMessages[0].text, /Синих/);
  assert.match(telegramMessages[0].text, /Баланс команд/);
  assert.match(telegramMessages[1].text, /регистрация.*отменена/i);
  assert.match(telegramMessages[1].text, /Участник попросил удалить запись/);
});

test("Cloudflare registration chooses randomly only among the least-filled teams", () => {
  const status = {
    teams: [
      { id: "red", count: 8, capacity: 8 },
      { id: "blue", count: 7, capacity: 8 },
      { id: "yellow", count: 7, capacity: 8 },
      { id: "green", count: 6, capacity: 8 }
    ]
  };
  assert.equal(chooseTeam(status, () => 0).id, "green");

  status.teams[3].count = 7;
  assert.equal(chooseTeam(status, () => 1).id, "yellow");
});

test("Cloudflare registration fills four teams evenly to 32 seats and stops", () => {
  const teams = ["red", "blue", "yellow", "green"].map((id) => ({
    id,
    count: 0,
    capacity: 8
  }));
  for (let index = 0; index < 32; index += 1) {
    const team = chooseTeam({ teams }, () => 0);
    assert.ok(team);
    team.count += 1;
  }
  assert.deepEqual(teams.map((team) => team.count), [8, 8, 8, 8]);
  assert.equal(chooseTeam({ teams }, () => 0), null);
});
