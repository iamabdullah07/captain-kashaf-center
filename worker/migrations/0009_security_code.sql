-- 12-character Security Code stored as salted PBKDF2 hash on admin_user

ALTER TABLE admin_user ADD COLUMN security_code_hash TEXT;
ALTER TABLE admin_user ADD COLUMN security_code_salt TEXT;
ALTER TABLE admin_user ADD COLUMN security_code_created_at INTEGER;
