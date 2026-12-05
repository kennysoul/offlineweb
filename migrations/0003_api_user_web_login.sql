-- API user web login prep: password hash + allow-web-login flag.
ALTER TABLE api_users ADD COLUMN password_hash TEXT;
ALTER TABLE api_users ADD COLUMN password_salt TEXT;
ALTER TABLE api_users ADD COLUMN web_login_enabled INTEGER NOT NULL DEFAULT 0;
