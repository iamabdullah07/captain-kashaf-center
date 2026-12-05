-- Owner email change with 6-digit OTP and 7-day cooldown + audit event column on login_attempts

ALTER TABLE admin_user ADD COLUMN email_last_changed_at INTEGER;

CREATE TABLE IF NOT EXISTS email_change_otps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  new_email TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  otp_salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_email_change_otps_created
  ON email_change_otps (created_at DESC);

ALTER TABLE login_attempts ADD COLUMN event TEXT;
