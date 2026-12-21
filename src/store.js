import Database from "better-sqlite3";
import { randomInt } from "node:crypto";
import path from "node:path";
import { mkdirSync } from "node:fs";

export const TEAMS = [
  { id: "red", name: "Красная", color: "#ff5268", emoji: "🔴" },
  { id: "blue", name: "Синяя", color: "#51a9ff", emoji: "🔵" },
  { id: "yellow", name: "Жёлтая", color: "#ffd84d", emoji: "🟡" },
  { id: "green", name: "Зелёная", color: "#54d99a", emoji: "🟢" }
];

export function createStore(databasePath) {
  if (databasePath !== ":memory:") {
    mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  }

  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      capacity INTEGER NOT NULL CHECK (capacity >= 4 AND capacity % 4 = 0),
      is_open INTEGER NOT NULL CHECK (is_open IN (0, 1))
    );
    INSERT OR IGNORE INTO settings (id, capacity, is_open) VALUES (1, 32, 0);

    CREATE TABLE IF NOT EXISTS registrations (
      telegram_id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      username TEXT,
      team TEXT NOT NULL CHECK (team IN ('red', 'blue', 'yellow', 'green')),
      created_at TEXT NOT NULL
    );
  `);

  const countsQuery = db.prepare(
    "SELECT team, COUNT(*) AS count FROM registrations GROUP BY team"
  );
  const getSettings = db.prepare("SELECT capacity, is_open FROM settings WHERE id = 1");

  function getCounts() {
    const counts = Object.fromEntries(TEAMS.map((team) => [team.id, 0]));
    for (const row of countsQuery.all()) counts[row.team] = row.count;
    return counts;
  }

  function getStatus() {
    const settings = getSettings.get();
    const counts = getCounts();
    const registered = Object.values(counts).reduce((sum, count) => sum + count, 0);
    return {
      capacity: settings.capacity,
      isOpen: Boolean(settings.is_open),
      registered,
      remaining: Math.max(0, settings.capacity - registered),
      teams: TEAMS.map((team) => ({
        ...team,
        count: counts[team.id],
        capacity: settings.capacity / TEAMS.length
      }))
    };
  }

  const registerTransaction = db.transaction(({ telegramId, fullName, username }) => {
    if (db.prepare("SELECT 1 FROM registrations WHERE telegram_id = ?").get(telegramId)) {
      const error = new Error("Этот Telegram-аккаунт уже зарегистрирован.");
      error.code = "ALREADY_REGISTERED";
      throw error;
    }

    const settings = getSettings.get();
    if (!settings.is_open) {
      const error = new Error("Регистрация сейчас закрыта.");
      error.code = "REGISTRATION_CLOSED";
      throw error;
    }

    const counts = getCounts();
    const teamCapacity = settings.capacity / TEAMS.length;
    const availableTeams = TEAMS.filter((team) => counts[team.id] < teamCapacity);
    if (availableTeams.length === 0) {
      const error = new Error("Свободных мест больше нет.");
      error.code = "REGISTRATION_FULL";
      throw error;
    }

    const leastFilledCount = Math.min(...availableTeams.map((team) => counts[team.id]));
    const leastFilledTeams = availableTeams.filter((team) => counts[team.id] === leastFilledCount);
    const team = leastFilledTeams[randomInt(leastFilledTeams.length)];

    db.prepare(`
      INSERT INTO registrations (telegram_id, full_name, username, team, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(telegramId, fullName, username || null, team.id, new Date().toISOString());

    return team;
  });

  function register(details) {
    return registerTransaction.immediate(details);
  }

  const updateSettingsTransaction = db.transaction(({ capacity, isOpen }) => {
    if (!Number.isInteger(capacity) || capacity < 4 || capacity % 4 !== 0) {
      const error = new Error("Количество мест должно быть кратно 4 и не меньше 4.");
      error.code = "INVALID_CAPACITY";
      throw error;
    }

    const counts = getCounts();
    const registered = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const busiestTeam = Math.max(...Object.values(counts));
    if (capacity < registered || capacity / TEAMS.length < busiestTeam) {
      const error = new Error("Нельзя уменьшить лимит ниже уже зарегистрированных участников и распределённых мест.");
      error.code = "CAPACITY_BELOW_REGISTERED";
      throw error;
    }
    if (isOpen && registered >= capacity) {
      const error = new Error("Все места уже заняты. Увеличьте лимит, чтобы открыть регистрацию.");
      error.code = "REGISTRATION_FULL";
      throw error;
    }

    db.prepare("UPDATE settings SET capacity = ?, is_open = ? WHERE id = 1")
      .run(capacity, isOpen ? 1 : 0);
  });

  function updateSettings(settings) {
    updateSettingsTransaction.immediate(settings);
    return getStatus();
  }

  function listRegistrations() {
    return db.prepare(`
      SELECT full_name AS fullName, username, team, created_at AS createdAt
      FROM registrations
      ORDER BY created_at DESC
    `).all();
  }

  function close() {
    db.close();
  }

  return { close, getStatus, listRegistrations, register, updateSettings };
}
