const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const adminMessage = document.querySelector("#admin-message");
const adminContent = document.querySelector("#admin-content");
const loginPanel = document.querySelector("#admin-login");
const loginButton = document.querySelector("#admin-login-button");
const teams = [
  { id: "red", name: "Красная", emoji: "🔴" },
  { id: "blue", name: "Синяя", emoji: "🔵" },
  { id: "yellow", name: "Жёлтая", emoji: "🟡" },
  { id: "green", name: "Зелёная", emoji: "🟢" }
];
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
    row.dataset.telegramId = registration.telegramId;

    const nameCell = document.createElement("td");
    const nameInput = document.createElement("input");
    nameInput.className = "admin-row-input";
    nameInput.name = "fullName";
    nameInput.maxLength = 80;
    nameInput.value = registration.fullName;
    nameInput.setAttribute("aria-label", "Имя участника");
    nameCell.append(nameInput);

    const telegramCell = document.createElement("td");
    const usernameInput = document.createElement("input");
    usernameInput.className = "admin-row-input";
    usernameInput.name = "username";
    usernameInput.maxLength = 32;
    usernameInput.placeholder = "нет username";
    usernameInput.value = registration.username || "";
    usernameInput.setAttribute("aria-label", "Telegram username");
    const profileLink = document.createElement("a");
    profileLink.className = "admin-profile-link";
    profileLink.href = registration.username
      ? `https://t.me/${encodeURIComponent(registration.username)}`
      : `tg://user?id=${encodeURIComponent(registration.telegramId)}`;
    profileLink.target = "_blank";
    profileLink.rel = "noopener noreferrer";
    profileLink.textContent = "Открыть профиль";
    telegramCell.append(usernameInput, profileLink);

    const phoneCell = document.createElement("td");
    const phoneInput = document.createElement("input");
    phoneInput.className = "admin-row-input";
    phoneInput.name = "phoneNumber";
    phoneInput.type = "tel";
    phoneInput.placeholder = "+79990000000";
    phoneInput.value = registration.phoneNumber || "";
    phoneInput.setAttribute("aria-label", "Телефон участника");
    const phoneStatus = document.createElement("span");
    phoneStatus.className = "admin-phone-status";
    phoneStatus.textContent = registration.phoneVerified ? "Подтверждён Telegram" : "Не подтверждён";
    phoneCell.append(phoneInput, phoneStatus);

    const teamCell = document.createElement("td");
    const teamSelect = document.createElement("select");
    teamSelect.className = "admin-row-select";
    teamSelect.name = "team";
    teamSelect.setAttribute("aria-label", "Команда участника");
    for (const team of teams) {
      const option = document.createElement("option");
      option.value = team.id;
      option.textContent = `${team.emoji} ${team.name}`;
      option.selected = team.id === registration.team;
      teamSelect.append(option);
    }
    teamCell.append(teamSelect);

    const dateCell = document.createElement("td");
    dateCell.textContent = new Date(registration.createdAt).toLocaleString("ru-RU");

    const actionsCell = document.createElement("td");
    actionsCell.className = "admin-row-actions";
    const saveButton = document.createElement("button");
    saveButton.className = "button button-secondary";
    saveButton.type = "button";
    saveButton.dataset.action = "save";
    saveButton.textContent = "Сохранить";
    const deleteButton = document.createElement("button");
    deleteButton.className = "button button-secondary button-danger";
    deleteButton.type = "button";
    deleteButton.dataset.action = "delete";
    deleteButton.textContent = "Удалить";
    actionsCell.append(saveButton, deleteButton);

    row.append(nameCell, telegramCell, phoneCell, teamCell, dateCell, actionsCell);
    body.append(row);
  }
}

function renderStatus(status) {
  currentStatus = status;
  document.querySelector("#admin-summary").textContent =
    `${status.registered} из ${status.capacity} участников · осталось ${status.remaining}`;
  document.querySelector("#capacity-input").value = status.capacity / teams.length;
  document.querySelector("#capacity-note").textContent = `Общий лимит: ${status.capacity} участников`;
  const teamStats = document.querySelector("#admin-team-stats");
  teamStats.replaceChildren();
  for (const team of status.teams) {
    const card = document.createElement("div");
    card.className = "admin-team-stat";
    const name = document.createElement("span");
    name.textContent = `${team.emoji} ${team.name}`;
    const count = document.createElement("strong");
    count.textContent = `${team.count} / ${team.capacity}`;
    card.append(name, count);
    teamStats.append(card);
  }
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
  const perTeam = Number(document.querySelector("#capacity-input").value);
  const capacity = perTeam * teams.length;
  if (!Number.isSafeInteger(perTeam) || perTeam < 1 || !Number.isSafeInteger(capacity)) {
    adminMessage.textContent = "Введите положительное целое число мест для каждой команды.";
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

document.querySelector("#registrations-body").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const row = button.closest("tr");
  const telegramId = row.dataset.telegramId;
  const path = `/api/admin/registrations/${encodeURIComponent(telegramId)}`;
  button.disabled = true;

  try {
    if (button.dataset.action === "delete") {
      if (!window.confirm("Удалить регистрацию этого участника?")) return;
      await api(path, { method: "DELETE" });
    } else {
      await api(path, {
        method: "PATCH",
        body: JSON.stringify({
          fullName: row.querySelector('[name="fullName"]').value,
          username: row.querySelector('[name="username"]').value,
          phoneNumber: row.querySelector('[name="phoneNumber"]').value,
          team: row.querySelector('[name="team"]').value
        })
      });
    }
    await refresh();
  } catch (error) {
    adminMessage.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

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
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const count = reducedMotion ? 20 : 36;
  for (let index = 0; index < count; index += 1) {
    const flake = document.createElement("span");
    flake.className = "snowflake";
    flake.textContent = Math.random() > 0.22 ? "❄" : "✦";
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.opacity = `${0.35 + Math.random() * 0.5}`;
    flake.style.fontSize = `${10 + Math.random() * 11}px`;
    const duration = reducedMotion ? 18 + Math.random() * 12 : 7 + Math.random() * 9;
    flake.style.animationDuration = `${duration}s`;
    flake.style.animationDelay = `${Math.random() * -duration}s`;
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
