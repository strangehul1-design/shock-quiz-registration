CREATE TABLE auth_nonces (
    nonce_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL
);

CREATE INDEX auth_nonces_expires_at ON auth_nonces(expires_at);

CREATE TABLE admin_sessions (
    token_hash TEXT PRIMARY KEY,
    telegram_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE INDEX admin_sessions_expires_at ON admin_sessions(expires_at);
