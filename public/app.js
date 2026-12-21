const config = window.SHOCK_CONFIG || {};
const apiBaseUrl = (config.apiBaseUrl || "").replace(/\/+$/, "");
const telegram = window.Telegram?.WebApp;
const teamNames = { red: "Красных", blue: "Синих", yellow: "Жёлтых", green: "Зелёных" };
const teamEmojis = { red: "🔴", blue: "🔵", yellow: "🟡", green: "🟢" };
const params = new URLSearchParams(window.location.search);
const isRegistrationView = params.get("view") === "register";
const form = document.querySelector("#registration-form");
const fullNameInput = document.querySelector("#full-name");
const ageInput = document.querySelector("#age");
const ageGuidance = document.querySelector("#age-guidance");
const spinButton = document.querySelector("#spin-button");
const message = document.querySelector("#registration-message");
const result = document.querySelector("#registration-result");
const wheel = document.querySelector("#wheel");
const wheelWrap = document.querySelector("#team-wheel");
let registrationComplete = false;

window.addEventListener("pageshow", () => {
  const root = document.documentElement;
  const previousScrollBehavior = root.style.scrollBehavior;
  root.style.scrollBehavior = "auto";
  window.scrollTo(0, 0);
  root.style.scrollBehavior = previousScrollBehavior;
}, { once: true });

if (telegram) {
  telegram.ready();
  telegram.expand();
}

function showMessage(text) {
  message.textContent = text;
}

function updateAgeGuidance() {
  const age = ageInput.valueAsNumber;
  const ageIsValid = Number.isInteger(age) && age >= 14 && age <= 17;
  ageGuidance.hidden = !Number.isFinite(age) || ageIsValid;
  message.textContent = "";
}

ageInput.addEventListener("input", updateAgeGuidance);

function setRegistrationMode() {
  if (!isRegistrationView) return;
  document.body.classList.add("registration-view");
  document.querySelector("#registration-title").textContent = "Выбери свою команду";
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

  if (!registrationComplete && isRegistrationView && telegram?.initData && status.isOpen && status.remaining > 0) {
    form.hidden = false;
  } else if (!registrationComplete && isRegistrationView) {
    form.hidden = true;
    if (!telegram?.initData) {
      showMessage("Откройте регистрацию через кнопку в Telegram-боте, чтобы подтвердить аккаунт.");
    } else if (!status.isOpen) {
      showMessage("Регистрация пока закрыта. Следите за сообщениями организатора.");
    } else {
      showMessage("Свободных мест больше нет.");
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
    if (isRegistrationView) showMessage("Сервис регистрации ещё настраивается.");
    return;
  }

  try {
    const response = await fetch(`${apiBaseUrl}/api/status`);
    if (!response.ok) throw new Error("Не удалось загрузить статус регистрации.");
    updateStatus(await response.json());
  } catch {
    document.querySelector("#capacity-count").textContent = "Недоступно";
    document.querySelector("#capacity-note").textContent = "Не удалось связаться с сервером";
    if (isRegistrationView) showMessage("Сервис временно недоступен. Попробуйте позже.");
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
  title.textContent = `Ты в команде ${teamNames[team.id]}!`;
  const subtitle = document.createElement("p");
  subtitle.textContent = notificationDelivered
    ? "Запись сохранена. Удачи на квизе!"
    : "Запись сохранена, но не удалось отправить подтверждение в Telegram.";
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
  const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1400 : 2450;
  return new Promise((resolve) => window.setTimeout(resolve, duration));
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!telegram?.initData) {
    showMessage("Откройте приложение через Telegram-бота, чтобы зарегистрироваться.");
    return;
  }

  const fullName = fullNameInput.value.trim();
  if (fullName.length < 2 || fullName.length > 80) {
    showMessage("Введите имя или ФИО (от 2 до 80 символов).");
    fullNameInput.focus();
    return;
  }
  const age = ageInput.valueAsNumber;
  if (!Number.isFinite(age)) {
    showMessage("Укажи свой возраст целым числом.");
    ageInput.focus();
    return;
  }

  message.textContent = "";
  spinButton.disabled = true;
  const buttonLabel = spinButton.querySelector("span:first-child");
  buttonLabel.textContent = "Подтверждаем участие…";

  try {
    const response = await fetch(`${apiBaseUrl}/api/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Init-Data": telegram.initData
      },
      body: JSON.stringify({ fullName, age })
    });
    const data = await response.json();
    if (!response.ok) {
      const errorMessage = data.error || "Не удалось завершить регистрацию.";
      if (typeof data.adminNotificationDelivered === "boolean") {
        ageGuidance.textContent = errorMessage;
        ageGuidance.hidden = false;
        if (!data.adminNotificationDelivered) {
          showMessage("Организаторам не удалось отправить уведомление. Свяжись с ними по ссылке на сайте.");
        }
        return;
      }
      throw new Error(errorMessage);
    }
    buttonLabel.textContent = "Колесо крутится…";
    spinButton.classList.add("spinning");
    await spinWheel(data.team.id);
    let notificationDelivered = false;
    try {
      const notificationResponse = await fetch(`${apiBaseUrl}/api/register/complete`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Telegram-Init-Data": telegram.initData
        }
      });
      const notification = await notificationResponse.json();
      notificationDelivered = notificationResponse.ok && notification.notificationDelivered;
    } catch {
      notificationDelivered = false;
    }
    showTeamResult(data.team, notificationDelivered);
    updateStatus(data.status);
  } catch (error) {
    showMessage(error.message);
  } finally {
    spinButton.disabled = false;
    spinButton.classList.remove("spinning");
    buttonLabel.textContent = "Поймать команду";
    spinButton.querySelector("span:last-child").textContent = "✦";
  }
});

document.querySelector("#register-link").addEventListener("click", (event) => {
  if (!config.botUsername || config.botUsername.includes("YOUR_BOT_USERNAME")) {
    event.preventDefault();
    showMessage("Бот скоро появится. Возвращайтесь немного позже!");
    document.querySelector("#register").scrollIntoView({ behavior: "smooth" });
    return;
  }
  event.currentTarget.href = `https://t.me/${encodeURIComponent(config.botUsername)}?start=register`;
  event.currentTarget.target = "_blank";
  event.currentTarget.rel = "noopener noreferrer";
});

function addSnowflakes() {
  const container = document.querySelector(".snow");
  for (let index = 0; index < 36; index += 1) {
    const flake = document.createElement("span");
    flake.className = "snowflake";
    flake.textContent = Math.random() > 0.3 ? "❄" : "✦";
    flake.style.left = `${Math.random() * 100}%`;
    flake.style.opacity = `${0.4 + Math.random() * 0.45}`;
    flake.style.fontSize = `${9 + Math.random() * 9}px`;
    flake.style.animationDuration = `${8 + Math.random() * 10}s`;
    flake.style.animationDelay = `${Math.random() * -20}s`;
    container.append(flake);
  }
}

addSnowflakes();
setRegistrationMode();
loadStatus();
