-- Single active login per user. Only the SHA-256 digest is stored.
CREATE TABLE auth_sessions (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  digest TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL
);

ALTER TABLE password_change_notifications ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_password_challenge ON password_change_notifications(user_id, id);

CREATE TRIGGER revoke_user_credentials AFTER UPDATE OF password, role_id, tenant_id, is_active ON users
BEGIN
  DELETE FROM auth_sessions WHERE user_id = NEW.id;
  UPDATE password_change_notifications SET is_used = 1 WHERE user_id = NEW.id AND is_used = 0;
END;
