-- Admin API token (same list model as regular users)
ALTER TABLE admins ADD COLUMN token_hash TEXT;
ALTER TABLE admins ADD COLUMN token_enc TEXT;
ALTER TABLE admins ADD COLUMN path_id TEXT NOT NULL DEFAULT '';
ALTER TABLE admins ADD COLUMN path_alias TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_admins_token_hash ON admins(token_hash);
