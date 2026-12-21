import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";

test("Cloudflare D1 schema enforces registration state and balanced team capacity", () => {
  const db = new Database(":memory:");
  try {
    db.exec(readFileSync("cloudflare/migrations/0001_init.sql", "utf8"));
    db.exec(readFileSync("cloudflare/migrations/0002_web_auth.sql", "utf8"));
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_nonces'").get());
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'admin_sessions'").get());

    const insert = db.prepare(`
      INSERT INTO registrations (telegram_id, full_name, username, team, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    assert.throws(
      () => insert.run("1", "Участник 1", null, "red", "2026-01-01T00:00:00Z"),
      /REGISTRATION_CLOSED/
    );

    db.prepare("UPDATE settings SET is_open = 1 WHERE id = 1").run();
    for (const team of ["red", "blue", "yellow", "green"]) {
      for (let index = 0; index < 8; index += 1) {
        insert.run(`${team}-${index}`, "Участник", null, team, "2026-01-01T00:00:00Z");
      }
    }

    assert.throws(
      () => insert.run("extra", "Участник", null, "red", "2026-01-01T00:00:00Z"),
      /TEAM_FULL/
    );
    assert.throws(
      () => db.prepare("UPDATE settings SET capacity = 28 WHERE id = 1").run(),
      /CAPACITY_BELOW_REGISTERED/
    );
  } finally {
    db.close();
  }
});
