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
    const nameCell = document.createElement("td");
    const nameInput = document.createElement("input");
    nameInput.className = "admin-registration-input";
    nameInput.type = "text";
    nameInput.maxLength = 80;
    nameInput.value = registration.fullName;
    nameInput.setAttribute("aria-label", `Имя участника ${registration.fullName}`);
    nameCell.append(nameInput);

    const telegramCell = document.createElement("td");
    telegramCell.textContent = registration.username ? `@${registration.username}` : "нет username";

    const teamCell = document.createElement("td");
    const teamSelect = document.createElement("select");
    teamSelect.className = "admin-registration-team";
    teamSelect.setAttribute("aria-label", `Команда участника ${registration.fullName}`);
    for (const [id, label] of Object.entries(teamNames)) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = label;
      option.selected = id === registration.team;
      teamSelect.append(option);
    }
    teamCell.append(teamSelect);

    const dateCell = document.createElement("td");
    dateCell.textContent = new Date(registration.createdAt).toLocaleString("ru-RU");

    const actionsCell = document.createElement("td");
    actionsCell.className = "admin-registration-actions";
    const reasonInput = document.createElement("input");
    reasonInput.className = "admin-notification-reason";
    reasonInput.type = "text";
    reasonInput.maxLength = 500;
    reasonInput.placeholder = "Причина смены команды / удаления";
    reasonInput.setAttribute("aria-label", `Причина уведомления для ${registration.fullName}`);

    const saveButton = document.createElement("button");
    saveButton.className = "button button-secondary";
    saveButton.type = "button";
    saveButton.textContent = "Сохранить";
    saveButton.addEventListener("click", async () => {
      const teamChanged = teamSelect.value !== registration.team;
      const reason = reasonInput.value.trim();
      if (teamChanged && !reason) {
        adminMessage.textContent = "Для смены команды укажите причину в поле уведомления.";
        return;
      }

      saveButton.disabled = true;
      try {
        const result = await api(`/api/admin/registrations/${encodeURIComponent(registration.telegramId)}`, {
          method: "PATCH",
          body: JSON.stringify({
            fullName: nameInput.value,
            username: registration.username || "",
            team: teamSelect.value,
            phoneNumber: registration.phoneNumber || "",
            reason
          })
        });
        if (await refresh()) {
          adminMessage.textContent = teamChanged && !result.notificationDelivered
            ? "Команда изменена, но Telegram не доставил уведомление участнику."
            : teamChanged
              ? "Команда изменена, участник уведомлён в Telegram."
              : "Данные участника обновлены.";
        }
      } catch (error) {
        adminMessage.textContent = error.message;
      } finally {
        saveButton.disabled = false;
      }
    });

    const deleteButton = document.createElement("button");
    deleteButton.className = "button button-secondary button-danger";
    deleteButton.type = "button";
    deleteButton.textContent = "Удалить";
    deleteButton.addEventListener("click", async () => {
      const reason = reasonInput.value.trim();
      if (!reason) {
        adminMessage.textContent = "Для удаления укажите причину в поле уведомления.";
        return;
      }
      if (!window.confirm(`Удалить участника «${registration.fullName}» и уведомить его в Telegram?\nПричина: ${reason}`)) return;
      deleteButton.disabled = true;
      try {
        const result = await api(`/api/admin/registrations/${encodeURIComponent(registration.telegramId)}`, {
          method: "DELETE",
          body: JSON.stringify({ reason })
        });
        if (await refresh()) {
          adminMessage.textContent = result.notificationDelivered
            ? "Участник удалён и уведомлён в Telegram."
            : "Участник удалён, но Telegram не доставил уведомление.";
        }
      } catch (error) {
        adminMessage.textContent = error.message;
      } finally {
        deleteButton.disabled = false;
      }
    });
    actionsCell.append(reasonInput, saveButton, deleteButton);

    row.append(nameCell, telegramCell, teamCell, dateCell, actionsCell);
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
    return true;
  } catch (error) {
    adminContent.hidden = true;
    adminMessage.textContent = error.message;
    return false;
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
    flake.style.opacity = `${0.4 + Math.random() * 0.45}`;
    flake.style.fontSize = `${9 + Math.random() * 9}px`;
    flake.style.animationDuration = `${8 + Math.random() * 10}s`;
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
