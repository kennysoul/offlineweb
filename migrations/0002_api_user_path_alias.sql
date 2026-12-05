-- Add display alias for path_id (used in admin submit dropdown).
ALTER TABLE api_users ADD COLUMN path_alias TEXT NOT NULL DEFAULT '';
