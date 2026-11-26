-- Admin Dashboard v2: access counters, report workflow, per-type retention, storage snapshots, and session metadata

ALTER TABLE links_files ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE links_files ADD COLUMN last_accessed_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_links_files_size
  ON links_files (status, size_bytes DESC);

CREATE INDEX IF NOT EXISTS idx_links_files_access
  ON links_files (status, access_count DESC);

CREATE TABLE IF NOT EXISTS daily_access_stats (
  usage_date TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('link', 'image', 'document', 'video')),
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usage_date, item_type)
);

CREATE TABLE IF NOT EXISTS daily_storage_snapshots (
  usage_date TEXT PRIMARY KEY,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'open'
  CHECK (status IN ('open', 'reviewing', 'resolved', 'dismissed'));
ALTER TABLE reports ADD COLUMN notes TEXT;
ALTER TABLE reports ADD COLUMN updated_at INTEGER;

UPDATE reports SET status = 'resolved' WHERE resolved = 1 AND status = 'open';
UPDATE reports SET updated_at = time WHERE updated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_reports_status_time
  ON reports (status, time DESC);

CREATE INDEX IF NOT EXISTS idx_cleanup_log_run_time
  ON cleanup_log (run_time DESC);

ALTER TABLE storage_stats ADD COLUMN retention_image_days INTEGER DEFAULT NULL;
ALTER TABLE storage_stats ADD COLUMN retention_document_days INTEGER DEFAULT NULL;
ALTER TABLE storage_stats ADD COLUMN retention_video_days INTEGER DEFAULT NULL;
ALTER TABLE storage_stats ADD COLUMN retention_link_days INTEGER DEFAULT NULL;

ALTER TABLE admin_sessions ADD COLUMN last_seen_at INTEGER;
ALTER TABLE admin_sessions ADD COLUMN label TEXT;

UPDATE admin_sessions SET last_seen_at = created_at WHERE last_seen_at IS NULL;
