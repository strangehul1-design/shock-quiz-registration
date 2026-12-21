CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    capacity INTEGER NOT NULL CHECK (capacity >= 4 AND capacity % 4 = 0),
    is_open INTEGER NOT NULL DEFAULT 0 CHECK (is_open IN (0, 1))
);

INSERT INTO settings (id, capacity, is_open) VALUES (1, 32, 0);

CREATE TABLE registrations (
    telegram_id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL CHECK (length(full_name) BETWEEN 2 AND 80),
    username TEXT,
    team TEXT NOT NULL CHECK (team IN ('red', 'blue', 'yellow', 'green')),
    created_at TEXT NOT NULL
);

CREATE INDEX registrations_created_at ON registrations(created_at);
CREATE INDEX registrations_team ON registrations(team);

CREATE TRIGGER registrations_guard
BEFORE INSERT ON registrations
BEGIN
    SELECT CASE
        WHEN (SELECT is_open FROM settings WHERE id = 1) != 1
        THEN RAISE(ABORT, 'REGISTRATION_CLOSED')
    END;
    SELECT CASE
        WHEN (
            SELECT COUNT(*) FROM registrations WHERE team = NEW.team
        ) >= (
            SELECT capacity / 4 FROM settings WHERE id = 1
        )
        THEN RAISE(ABORT, 'TEAM_FULL')
    END;
END;

CREATE TRIGGER settings_guard
BEFORE UPDATE OF capacity, is_open ON settings
BEGIN
    SELECT CASE
        WHEN NEW.capacity < 4 OR NEW.capacity % 4 != 0
        THEN RAISE(ABORT, 'INVALID_CAPACITY')
    END;
    SELECT CASE
        WHEN NEW.capacity < (SELECT COUNT(*) FROM registrations)
          OR NEW.capacity / 4 < COALESCE((
              SELECT MAX(team_count) FROM (
                  SELECT COUNT(*) AS team_count
                  FROM registrations
                  GROUP BY team
              )
          ), 0)
        THEN RAISE(ABORT, 'CAPACITY_BELOW_REGISTERED')
    END;
    SELECT CASE
        WHEN NEW.is_open = 1
          AND (SELECT COUNT(*) FROM registrations) >= NEW.capacity
        THEN RAISE(ABORT, 'REGISTRATION_FULL')
    END;
END;
