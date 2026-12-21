const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const telegram = window.Telegram?.WebApp;
const adminMessage = document.querySelector("#admin-message");
const adminContent = document.querySelector("#admin-content");
const teamNames = { red: "🔴 Красная", blue: "🔵 Синяя", yellow: "🟡 Жёлтая", green: "🟢 Зелёная" };
let currentStatus = null;

if (telegram) {
  telegram.ready();
  telegram.expand();
}

async function api(path, options = {}) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Init-Data": telegram?.initData || "",
      ...options.headers
    }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ошибка сервера.");
  return data;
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
} else if (!telegram?.initData) {
  adminMessage.textContent = "Откройте панель командой /admin в Telegram-боте.";
} else {
  refresh();
}
