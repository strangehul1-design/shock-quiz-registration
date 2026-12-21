CREATE TABLE verified_contacts (
    telegram_id TEXT PRIMARY KEY NOT NULL,
    phone_number TEXT NOT NULL UNIQUE,
    verified_at INTEGER NOT NULL
);

CREATE INDEX verified_contacts_verified_at ON verified_contacts(verified_at);

CREATE TRIGGER verified_contacts_insert_guard
BEFORE INSERT ON verified_contacts
WHEN EXISTS (
    SELECT 1 FROM registrations
    WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
)
BEGIN
    SELECT RAISE(ABORT, 'PHONE_ALREADY_REGISTERED');
END;

CREATE TRIGGER verified_contacts_update_guard
BEFORE UPDATE OF telegram_id, phone_number ON verified_contacts
WHEN EXISTS (
    SELECT 1 FROM registrations
    WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
)
BEGIN
    SELECT RAISE(ABORT, 'PHONE_ALREADY_REGISTERED');
END;

CREATE TRIGGER registrations_phone_insert_guard
BEFORE INSERT ON registrations
WHEN NEW.phone_number IS NOT NULL AND (
    EXISTS (
        SELECT 1 FROM registrations
        WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
    )
    OR EXISTS (
        SELECT 1 FROM verified_contacts
        WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
    )
)
BEGIN
    SELECT RAISE(ABORT, 'PHONE_ALREADY_REGISTERED');
END;

CREATE TRIGGER registrations_phone_update_guard
BEFORE UPDATE OF telegram_id, phone_number ON registrations
WHEN NEW.phone_number IS NOT NULL AND (
    EXISTS (
        SELECT 1 FROM registrations
        WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
    )
    OR EXISTS (
        SELECT 1 FROM verified_contacts
        WHERE phone_number = NEW.phone_number AND telegram_id != NEW.telegram_id
    )
)
BEGIN
    SELECT RAISE(ABORT, 'PHONE_ALREADY_REGISTERED');
END;
