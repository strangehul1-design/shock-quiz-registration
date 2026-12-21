import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";

test("Cloudflare D1 schema enforces registration state and balanced team capacity", () => {
  const db = new Database(":memory:");
  try {
    db.exec(readFileSync("cloudflare/migrations/0001_init.sql", "utf8"));
    db.exec(readFileSync("cloudflare/migrations/0002_web_auth.sql", "utf8"));
    db.exec(readFileSync("cloudflare/migrations/0003_registration_management.sql", "utf8"));
    db.exec(readFileSync("cloudflare/migrations/0004_verified_contacts.sql", "utf8"));
    db.exec(readFileSync("cloudflare/migrations/0005_participant_notifications.sql", "utf8"));
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_nonces'").get());
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'admin_sessions'").get());
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'verified_contacts'").get());
    assert.ok(db.prepare("PRAGMA table_info(registrations)").all()
      .some((column) => column.name === "participant_notified_at"));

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
    assert.throws(
      () => db.prepare("UPDATE registrations SET team = 'blue' WHERE telegram_id = 'red-0'").run(),
      /TEAM_FULL/
    );

    db.prepare(`
      UPDATE registrations
      SET phone_number = ?, phone_verified = 1
      WHERE telegram_id = ?
    `).run("+12025550123", "red-0");
    const updated = db.prepare(
      "SELECT phone_number AS phoneNumber, phone_verified AS phoneVerified FROM registrations WHERE telegram_id = ?"
    ).get("red-0");
    assert.deepEqual(updated, { phoneNumber: "+12025550123", phoneVerified: 1 });

    db.prepare(`
      INSERT INTO verified_contacts (telegram_id, phone_number, verified_at)
      VALUES (?, ?, unixepoch())
    `).run("red-0", "+12025550123");
    db.prepare("UPDATE settings SET capacity = 36 WHERE id = 1").run();

    const insertWithPhone = db.prepare(`
      INSERT INTO registrations (
        telegram_id, full_name, username, phone_number, phone_verified, team, created_at
      ) VALUES (?, ?, NULL, ?, 1, 'red', ?)
    `);
    assert.throws(
      () => insertWithPhone.run("other-user", "Другой участник", "+12025550123", "2026-01-02T00:00:00Z"),
      /PHONE_ALREADY_REGISTERED/
    );
    assert.throws(
      () => db.prepare(`
        INSERT INTO verified_contacts (telegram_id, phone_number, verified_at)
        VALUES (?, ?, unixepoch())
      `).run("other-user", "+12025550123"),
      /PHONE_ALREADY_REGISTERED|UNIQUE constraint failed/
    );
  } finally {
    db.close();
  }
});
