const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const teamNames = { red: "Красная", blue: "Синяя", yellow: "Жёлтая", green: "Зелёная" };
const teamGroupNames = { red: "Красных", blue: "Синих", yellow: "Жёлтых", green: "Зелёных" };
const teamEmojis = { red: "🔴", blue: "🔵", yellow: "🟡", green: "🟢" };
const form = document.querySelector("#registration-form");
const loginPanel = document.querySelector("#telegram-login-panel");
const loginButton = document.querySelector("#telegram-login-button");
const fullNameInput = document.querySelector("#full-name");
const message = document.querySelector("#registration-message");
const result = document.querySelector("#registration-result");
const wheel = document.querySelector("#wheel");
const wheelWrap = document.querySelector("#team-wheel");
const wheelStatus = document.querySelector("#wheel-status");
const registrationState = document.querySelector("#registration-state");
let registrationComplete = false;
let authNonce = null;
let idToken = null;
let wheelAnimation = null;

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
  loginButton.querySelector("span:first-child").textContent = "Подтвердить участие через Telegram";
  loginButton.disabled = false;
}

function updateStatus(status) {
  document.querySelector("#capacity-count").textContent = `${status.registered} из ${status.capacity}`;
  document.querySelector("#capacity-bar").style.width = `${status.capacity ? status.registered / status.capacity * 100 : 0}%`;
  const canRegister = status.isOpen && status.remaining > 0;
  document.querySelector("#capacity-note").textContent = canRegister
    ? `Свободно ${status.remaining} ${plural(status.remaining, ["место", "места", "мест"])}`
    : status.isOpen ? "Свободных мест больше нет" : "Регистрация сейчас закрыта";
  registrationState.textContent = canRegister
    ? "Регистрация открыта"
    : status.isOpen ? "Мест не осталось" : "Регистрация закрыта";
  registrationState.classList.toggle("is-open", canRegister);
  document.querySelectorAll(".team-card").forEach((card) => {
    const id = ["red", "blue", "yellow", "green"].find((name) => card.classList.contains(`team-${name}`));
    const team = status.teams.find((item) => item.id === id);
    if (team) card.querySelector(".team-count").textContent = `${team.count} из ${team.capacity}`;
  });

  if (!registrationComplete) {
    form.hidden = !canRegister;
    wheelWrap.hidden = !canRegister;
    loginPanel.hidden = !canRegister;
    showMessage(canRegister ? "" : status.isOpen
      ? "Все места уже заняты. Следите за новостями организатора."
      : "Регистрация пока закрыта. Следите за новостями организатора.");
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
    registrationState.textContent = "Скоро";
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
    registrationState.textContent = "Статус недоступен";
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
  wheelWrap.hidden = false;
  const emoji = document.createElement("div");
  emoji.className = "result-color";
  emoji.textContent = team.emoji || teamEmojis[team.id];
  const title = document.createElement("h3");
  title.textContent = `Ты в команде «${teamGroupNames[team.id] || team.name || teamNames[team.id]}»!`;
  const subtitle = document.createElement("p");
  subtitle.textContent = notificationDelivered
    ? "Запись сохранена. Удачи на квизе!"
    : "Запись сохранена, но организатор не получил уведомление.";
  card.append(wheelWrap, emoji, title, subtitle);
  result.append(card);
}

function currentWheelAngle() {
  const transform = getComputedStyle(wheel).transform;
  if (transform === "none") return 0;
  if (typeof DOMMatrixReadOnly === "undefined") {
    const values = transform.match(/^matrix\(([^)]+)\)$/)?.[1].split(",").map(Number);
    if (!values || values.length < 2) return 0;
    return (Math.atan2(values[1], values[0]) * 180 / Math.PI + 360) % 360;
  }
  const matrix = new DOMMatrixReadOnly(transform);
  return (Math.atan2(matrix.b, matrix.a) * 180 / Math.PI + 360) % 360;
}

function startWheelSpin() {
  wheelWrap.hidden = false;
  wheel.classList.add("is-spinning");
  wheelStatus.textContent = "Подтверждаем участие и подбираем команду…";
  if (typeof wheel.animate !== "function") return;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  wheelAnimation = wheel.animate(
    [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }],
    { duration: reducedMotion ? 1100 : 700, iterations: Infinity, easing: "linear" }
  );
}

async function stopWheelOnTeam(teamId) {
  const teamCenters = { red: 45, blue: 135, yellow: 225, green: 315 };
  const targetAngle = 360 - teamCenters[teamId];
  if (typeof wheel.animate !== "function") {
    wheel.style.transform = `rotate(${targetAngle}deg)`;
    wheel.classList.remove("is-spinning");
    wheelStatus.textContent = `Выпала команда «${teamGroupNames[teamId] || teamNames[teamId]}»`;
    return;
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const currentAngle = currentWheelAngle();
  wheelAnimation?.cancel();
  wheel.style.transform = `rotate(${currentAngle}deg)`;
  const adjustment = (targetAngle - currentAngle + 360) % 360;
  const turns = reducedMotion ? 2 : 5;
  const stopAngle = currentAngle + turns * 360 + adjustment;
  const animation = wheel.animate(
    [{ transform: `rotate(${currentAngle}deg)` }, { transform: `rotate(${stopAngle}deg)` }],
    { duration: reducedMotion ? 1700 : 3200, easing: "cubic-bezier(.12, .72, .12, 1)", fill: "forwards" }
  );
  wheelAnimation = animation;
  await animation.finished;
  wheel.style.transform = `rotate(${stopAngle}deg)`;
  animation.cancel();
  wheelAnimation = null;
  wheel.classList.remove("is-spinning");
  wheelStatus.textContent = `Выпала команда «${teamGroupNames[teamId] || teamNames[teamId]}»`;
}

async function registerParticipant() {
  const fullName = fullNameInput.value.trim();
  message.textContent = "";
  loginButton.disabled = true;
  loginButton.querySelector("span:first-child").textContent = "Записываем…";
  startWheelSpin();

  try {
    const response = await fetch(`${apiBaseUrl}/api/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName, idToken, nonce: authNonce })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось завершить регистрацию.");
    await stopWheelOnTeam(data.team.id);
    showTeamResult(data.team, data.notificationDelivered);
    updateStatus(data.status);
  } catch (error) {
    wheelAnimation?.cancel();
    wheelAnimation = null;
    wheel.style.transform = "rotate(0deg)";
    wheel.classList.remove("is-spinning");
    wheelStatus.textContent = "Команда пока не выбрана. Попробуй подтвердить участие ещё раз.";
    showMessage(error.message);
    if (error.message.includes("Войдите ещё раз") || error.message.includes("истекла")) {
      idToken = null;
      authNonce = null;
      loginButton.disabled = true;
      prepareLogin().catch((nonceError) => showMessage(nonceError.message));
    }
  } finally {
    if (!registrationComplete) {
      loginButton.disabled = !authNonce;
      loginButton.querySelector("span:first-child").textContent = "Подтвердить участие через Telegram";
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const fullName = fullNameInput.value.trim();
  if (fullName.length < 2 || fullName.length > 80) {
    showMessage("Введи имя или ФИО (от 2 до 80 символов).");
    fullNameInput.focus();
    return;
  }
  if (!authNonce || !clientIdIsConfigured() || !window.Telegram?.Login?.auth) {
    showMessage("Подтверждение через Telegram временно недоступно.");
    return;
  }

  loginButton.disabled = true;
  loginButton.querySelector("span:first-child").textContent = "Ожидаем подтверждение…";
  window.Telegram.Login.auth(
    { client_id: Number(config.telegramClientId), scope: ["profile", "phone"], nonce: authNonce, lang: "ru" },
    async (result) => {
      if (!result?.id_token) {
        loginButton.disabled = false;
        loginButton.querySelector("span:first-child").textContent = "Подтвердить участие через Telegram";
        showMessage(result?.error ? "Подтверждение отменено. Попробуй ещё раз." : "Telegram не подтвердил участие.");
        return;
      }
      if (result.user?.phone_number_verified !== true || typeof result.user.phone_number !== "string") {
        authNonce = null;
        loginButton.disabled = true;
        loginButton.querySelector("span:first-child").textContent = "Подтвердить участие через Telegram";
        showMessage("Для участия подтверди передачу номера телефона в Telegram.");
        prepareLogin().catch((error) => showMessage(error.message));
        return;
      }
      idToken = result.id_token;
      await registerParticipant();
    }
  );
});

document.querySelector("#register-link").addEventListener("click", (event) => {
  event.preventDefault();
  document.querySelector("#register").scrollIntoView({ behavior: "smooth", block: "center" });
});

function addSnowflakes() {
  const container = document.querySelector(".snow");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const count = reducedMotion ? 28 : 52;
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
loadStatus();
