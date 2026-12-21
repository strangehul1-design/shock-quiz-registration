const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const adminMessage = document.querySelector("#admin-message");
const adminContent = document.querySelector("#admin-content");
const loginPanel = document.querySelector("#admin-login");
const loginButton = document.querySelector("#admin-login-button");
const teamNames = { red: "🔴 Красная", blue: "🔵 Синяя", yellow: "🟡 Жёлтая", green: "🟢 Зелёная" };
let currentStatus = null;
let authNonce = null;
let sessionToken = null;

async function api(path, options = {}) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
      ...options.headers
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ошибка сервера.");
  return data;
}

async function prepareLogin() {
  const response = await fetch(`${apiBaseUrl}/api/auth/nonce`, { method: "POST" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Не удалось подготовить безопасный вход.");
  authNonce = data.nonce;
  loginButton.disabled = false;
}

function renderRegistrations(registrations) {
  const body = document.querySelector("#registrations-body");
  body.replaceChildren();
  document.querySelector("#empty-list").hidden = registrations.length > 0;
  for (const registration of registrations) {
    const row = document.createElement("tr");
    const values = [
      registration.fullName,
      registration.username ? `@${registration.username}` : "нет username",
      teamNames[registration.team],
      new Date(registration.createdAt).toLocaleString("ru-RU")
    ];
    for (const value of values) {
      const cell = document.createElement("td");
      cell.textContent = value || "—";
      row.append(cell);
    }
    body.append(row);
  }
}

function renderStatus(status) {
  currentStatus = status;
  document.querySelector("#admin-summary").textContent =
    `${status.registered} из ${status.capacity} участников · осталось ${status.remaining}`;
  document.querySelector("#capacity-input").value = status.capacity;
  document.querySelector("#toggle-registration").textContent =
    status.isOpen ? "Закрыть регистрацию" : "Открыть регистрацию";
  document.querySelector("#toggle-registration").classList.toggle("button-danger", status.isOpen);
  document.querySelector("#admin-status").textContent =
    status.isOpen ? "Сейчас открыта" : "Сейчас закрыта";
}

async function refresh() {
  adminMessage.textContent = "Загружаем данные…";
  try {
    const data = await api("/api/admin/state");
    renderStatus(data.status);
    renderRegistrations(data.registrations);
    adminContent.hidden = false;
    adminMessage.textContent = "";
  } catch (error) {
    adminContent.hidden = true;
    adminMessage.textContent = error.message;
    if (error.message.includes("Сеанс истёк") || error.message.includes("Войдите в панель")) {
      sessionToken = null;
      loginPanel.hidden = false;
      loginButton.disabled = true;
      prepareLogin().catch((nonceError) => {
        adminMessage.textContent = nonceError.message;
      });
    }
  }
}

async function updateSettings(changes) {
  const saveButton = document.querySelector("#save-capacity");
  saveButton.disabled = true;
  try {
    const data = await api("/api/admin/settings", {
      method: "POST",
      body: JSON.stringify({ ...changes })
    });
    renderStatus(data.status);
    await refresh();
  } catch (error) {
    adminMessage.textContent = error.message;
  } finally {
    saveButton.disabled = false;
  }
}

document.querySelector("#save-capacity").addEventListener("click", () => {
  const capacity = Number(document.querySelector("#capacity-input").value);
  if (!Number.isInteger(capacity) || capacity < 4 || capacity % 4 !== 0) {
    adminMessage.textContent = "Количество мест должно быть кратно 4 и не меньше 4.";
    return;
  }
  adminMessage.textContent = "";
  updateSettings({ capacity, isOpen: currentStatus?.isOpen || false });
});

document.querySelector("#toggle-registration").addEventListener("click", () => {
  if (!currentStatus) return;
  adminMessage.textContent = "";
  updateSettings({ capacity: currentStatus.capacity, isOpen: !currentStatus.isOpen });
});

document.querySelector("#refresh-list").addEventListener("click", refresh);

loginButton.addEventListener("click", () => {
  if (!authNonce || !/^\d+$/.test(String(config.telegramClientId || "")) || !window.Telegram?.Login?.auth) {
    adminMessage.textContent = "Вход через Telegram временно недоступен.";
    return;
  }
  loginButton.disabled = true;
  window.Telegram.Login.auth(
    { client_id: Number(config.telegramClientId), scope: ["profile"], nonce: authNonce, lang: "ru" },
    async (result) => {
      if (!result?.id_token) {
        loginButton.disabled = false;
        adminMessage.textContent = result?.error ? "Вход отменён. Попробуйте ещё раз." : "Telegram не подтвердил аккаунт.";
        return;
      }
      try {
        const response = await fetch(`${apiBaseUrl}/api/admin/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ idToken: result.id_token, nonce: authNonce })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Не удалось войти в панель.");
        sessionToken = data.token;
        loginPanel.hidden = true;
        await refresh();
      } catch (error) {
        adminMessage.textContent = error.message;
        authNonce = null;
        loginButton.disabled = true;
        try {
          await prepareLogin();
        } catch (nonceError) {
          adminMessage.textContent = nonceError.message;
        }
      }
    }
  );
});

function addSnowflakes() {
  const container = document.querySelector(".snow");
  for (let index = 0; index < 28; index += 1) {
    const flake = document.createElement("span");
    flake.className = "snowflake";
    flake.textContent = "✦";
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.opacity = `${0.2 + Math.random() * 0.5}`;
    flake.style.fontSize = `${7 + Math.random() * 10}px`;
    flake.style.animationDuration = `${10 + Math.random() * 15}s`;
    flake.style.animationDelay = `${Math.random() * -20}s`;
    container.append(flake);
  }
}

addSnowflakes();
if (!apiBaseUrl || apiBaseUrl.includes("YOUR_BACKEND_HOST")) {
  adminMessage.textContent = "Панель ещё не подключена к серверу.";
} else if (!/^\d+$/.test(String(config.telegramClientId || ""))) {
  adminMessage.textContent = "Вход Telegram ещё настраивается.";
} else {
  loginPanel.hidden = false;
  adminMessage.textContent = "Войдите, чтобы просматривать регистрации и управлять настройками.";
  prepareLogin().catch((error) => {
    adminMessage.textContent = error.message;
  });
}
