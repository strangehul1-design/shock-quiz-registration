import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker, { chooseTeam, handleBotUpdate, isOwnTelegramContact } from "../cloudflare/worker.js";

const botToken = "123456:example-token-for-tests";

function createInitData() {
  const fields = new Map([
    ["auth_date", String(Math.floor(Date.now() / 1000))],
    ["query_id", "worker-test"],
    ["user", JSON.stringify({ id: 123456789, first_name: "Test" })]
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
    { url: "https://strangehul1-design.github.io/shock-quiz-registration/?view=register&v=wheel-admin-snow-20261221" }
  );
});

test("Cloudflare registration requires a previously verified Telegram contact", async () => {
  const request = new Request("https://api.example.test/api/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": createInitData(),
      Origin: "https://strangehul1-design.github.io"
    },
    body: JSON.stringify({ fullName: "Test User" })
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
