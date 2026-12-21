const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const teamNames = { red: "Красная", blue: "Синяя", yellow: "Жёлтая", green: "Зелёная" };
const teamEmojis = { red: "🔴", blue: "🔵", yellow: "🟡", green: "🟢" };
const form = document.querySelector("#registration-form");
const loginPanel = document.querySelector("#telegram-login-panel");
const loginButton = document.querySelector("#telegram-login-button");
const fullNameInput = document.querySelector("#full-name");
const spinButton = document.querySelector("#spin-button");
const message = document.querySelector("#registration-message");
const result = document.querySelector("#registration-result");
const wheel = document.querySelector("#wheel");
const wheelWrap = document.querySelector("#team-wheel");
let registrationComplete = false;
let authNonce = null;
let idToken = null;

function showMessage(text) {
  message.textContent = text;
}

function clientIdIsConfigured() {
  return /^\d+$/.test(String(config.telegramClientId || ""));
}

async function prepareLogin() {
  if (!clientIdIsConfigured()) {
    showMessage("Вход Telegram ещё настраивается. Попробуйте позже.");
    return;
  }
  const response = await fetch(`${apiBaseUrl}/api/auth/nonce`, { method: "POST" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Не удалось подготовить безопасный вход.");
  authNonce = data.nonce;
  loginButton.disabled = false;
}

function updateStatus(status) {
  document.querySelector("#capacity-count").textContent = `${status.registered} / ${status.capacity}`;
  document.querySelector("#capacity-bar").style.width = `${status.capacity ? status.registered / status.capacity * 100 : 0}%`;
  document.querySelector("#capacity-note").textContent = status.isOpen
    ? `Осталось ${status.remaining} ${plural(status.remaining, ["место", "места", "мест"])}`
    : "Регистрация сейчас закрыта";
  document.querySelectorAll(".team-card").forEach((card) => {
    const id = ["red", "blue", "yellow", "green"].find((name) => card.classList.contains(`team-${name}`));
    const team = status.teams.find((item) => item.id === id);
    if (team) card.querySelector(".team-count").textContent = `${team.count}/${team.capacity}`;
  });

  if (!registrationComplete) {
    form.hidden = true;
    loginPanel.hidden = true;
    if (!status.isOpen) {
      showMessage("Регистрация пока закрыта. Следите за сообщениями организатора.");
    } else if (status.remaining < 1) {
      showMessage("Свободных мест больше нет.");
    } else if (!idToken) {
      loginPanel.hidden = false;
    }
  }
}

function plural(number, forms) {
  const n = Math.abs(number) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

async function loadStatus() {
  if (!apiBaseUrl || apiBaseUrl.includes("YOUR_BACKEND_HOST")) {
    document.querySelector("#capacity-count").textContent = "Скоро";
    document.querySelector("#capacity-note").textContent = "Регистрация скоро откроется";
    showMessage("Сервис регистрации ещё настраивается.");
    return;
  }

  try {
    const response = await fetch(`${apiBaseUrl}/api/status`);
    if (!response.ok) throw new Error("Не удалось загрузить статус регистрации.");
    const status = await response.json();
    updateStatus(status);
    if (status.isOpen && status.remaining > 0) await prepareLogin();
  } catch (error) {
    document.querySelector("#capacity-count").textContent = "Недоступно";
    document.querySelector("#capacity-note").textContent = "Не удалось связаться с сервером";
    showMessage(error.message || "Сервис временно недоступен. Попробуйте позже.");
  }
}

function showTeamResult(team, notificationDelivered) {
  registrationComplete = true;
  form.hidden = true;
  result.innerHTML = "";
  const card = document.createElement("div");
  card.className = "result-card";
  card.style.borderColor = `${team.color}88`;
  const emoji = document.createElement("div");
  emoji.className = "result-color";
  emoji.textContent = team.emoji || teamEmojis[team.id];
  const title = document.createElement("h3");
  title.textContent = `Ты в команде «${team.name || teamNames[team.id]}»!`;
  const subtitle = document.createElement("p");
  subtitle.textContent = notificationDelivered
    ? "Запись сохранена. Удачи на квизе!"
    : "Запись сохранена, но организатор не получил уведомление.";
  card.append(emoji, title, subtitle);
  result.append(card);
}

function spinWheel(teamId) {
  const teamCenters = { red: 45, blue: 135, yellow: 225, green: 315 };
  const target = 5 * 360 + (360 - teamCenters[teamId]);
  wheel.style.setProperty("--wheel-stop", `${target}deg`);
  wheelWrap.hidden = false;
  wheel.classList.remove("is-spinning");
  void wheel.offsetWidth;
  wheel.classList.add("is-spinning");
  return new Promise((resolve) => window.setTimeout(resolve, 2450));
}

loginButton.addEventListener("click", () => {
  if (!authNonce || !clientIdIsConfigured() || !window.Telegram?.Login?.auth) {
    showMessage("Вход через Telegram временно недоступен.");
    return;
  }
  loginButton.disabled = true;
  window.Telegram.Login.auth(
    { client_id: Number(config.telegramClientId), scope: ["profile", "phone"], nonce: authNonce, lang: "ru" },
    (result) => {
      if (!result?.id_token) {
        loginButton.disabled = false;
        showMessage(result?.error ? "Вход отменён. Попробуйте ещё раз." : "Telegram не подтвердил аккаунт.");
        return;
      }
      if (result.user?.phone_number_verified !== true || typeof result.user.phone_number !== "string") {
        authNonce = null;
        form.hidden = true;
        loginPanel.hidden = false;
        loginButton.disabled = true;
        showMessage("Для регистрации нужно подтвердить передачу номера телефона через Telegram.");
        prepareLogin().catch((error) => showMessage(error.message));
        return;
      }
      idToken = result.id_token;
      loginPanel.hidden = true;
      form.hidden = false;
      document.querySelector("#registration-title").textContent = "Выбери свою команду";
      if (typeof result.user?.name === "string" && !fullNameInput.value) {
        fullNameInput.value = result.user.name.slice(0, 80);
      }
      showMessage("");
      fullNameInput.focus();
    }
  );
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!idToken || !authNonce) {
    showMessage("Сначала войдите через Telegram.");
    return;
  }

  const fullName = fullNameInput.value.trim();
  if (fullName.length < 2 || fullName.length > 80) {
    showMessage("Введите имя или ФИО (от 2 до 80 символов).");
    fullNameInput.focus();
    return;
  }

  message.textContent = "";
  spinButton.disabled = true;
  spinButton.classList.add("spinning");
  spinButton.querySelector("span:first-child").textContent = "Колесо крутится…";
  const wheel = ["🔴", "🔵", "🟡", "🟢"];
  const wheelTimer = window.setInterval(() => {
    spinButton.querySelector("span:last-child").textContent = wheel[Math.floor(Math.random() * wheel.length)];
  }, 110);

  try {
    const response = await fetch(`${apiBaseUrl}/api/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName, idToken, nonce: authNonce })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось завершить регистрацию.");
    await spinWheel(data.team.id);
    showTeamResult(data.team, data.notificationDelivered);
    updateStatus(data.status);
  } catch (error) {
    showMessage(error.message);
    if (error.message.includes("Войдите ещё раз") || error.message.includes("истекла")) {
      idToken = null;
      authNonce = null;
      form.hidden = true;
      loginPanel.hidden = false;
      loginButton.disabled = true;
      prepareLogin().catch((nonceError) => showMessage(nonceError.message));
    }
  } finally {
    window.clearInterval(wheelTimer);
    spinButton.disabled = false;
    spinButton.classList.remove("spinning");
    spinButton.querySelector("span:first-child").textContent = "Выбрать команду";
    spinButton.querySelector("span:last-child").textContent = "✦";
  }
});

document.querySelector("#register-link").addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector("#register").scrollIntoView({ behavior: "smooth", block: "center" });
});

function addSnowflakes() {
  const container = document.querySelector(".snow");
  for (let index = 0; index < 36; index += 1) {
    const flake = document.createElement("span");
    flake.className = "snowflake";
    flake.textContent = Math.random() > 0.6 ? "✦" : "·";
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.opacity = `${0.2 + Math.random() * 0.6}`;
    flake.style.fontSize = `${7 + Math.random() * 11}px`;
    flake.style.animationDuration = `${9 + Math.random() * 15}s`;
    flake.style.animationDelay = `${Math.random() * -20}s`;
    container.append(flake);
  }
}

addSnowflakes();
loadStatus();
