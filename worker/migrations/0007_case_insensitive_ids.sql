-- Enforce case-insensitive uniqueness and fast O(log N) lookups on short IDs
-- Existing legacy mixed-case IDs keep their canonical casing while matching any case on /f/:id and /p/:id.

CREATE UNIQUE INDEX IF NOT EXISTS idx_links_files_id_nocase
  ON links_files (id COLLATE NOCASE);

CREATE UNIQUE INDEX IF NOT EXISTS idx_upload_reservations_id_nocase
  ON upload_reservations (id COLLATE NOCASE);
