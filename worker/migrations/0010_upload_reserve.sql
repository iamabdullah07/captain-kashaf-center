-- Extend upload_reservations for two-phase Document QR Editor uploads (reserve -> parallel parse+upload -> ready)
ALTER TABLE upload_reservations ADD COLUMN status TEXT NOT NULL DEFAULT 'reserved';
ALTER TABLE upload_reservations ADD COLUMN file_name TEXT;
ALTER TABLE upload_reservations ADD COLUMN mime_type TEXT;
ALTER TABLE upload_reservations ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE upload_reservations ADD COLUMN category TEXT;
ALTER TABLE upload_reservations ADD COLUMN delete_token_hash TEXT;
ALTER TABLE upload_reservations ADD COLUMN r2_key TEXT;
ALTER TABLE upload_reservations ADD COLUMN created_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_upload_reservations_status_expires
  ON upload_reservations (status, expires_at);
