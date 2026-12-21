ALTER TABLE registrations ADD COLUMN phone_number TEXT;
ALTER TABLE registrations ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0
    CHECK (phone_verified IN (0, 1));

CREATE TRIGGER registrations_update_team_guard
BEFORE UPDATE OF team ON registrations
WHEN NEW.team != OLD.team
BEGIN
    SELECT CASE
        WHEN (
            SELECT COUNT(*) FROM registrations
            WHERE team = NEW.team AND telegram_id != OLD.telegram_id
        ) >= (
            SELECT capacity / 4 FROM settings WHERE id = 1
        )
        THEN RAISE(ABORT, 'TEAM_FULL')
    END;
END;
