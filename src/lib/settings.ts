export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = ?1")
    .bind(key)
    .first<{ value: string }>();
  return row ? row.value : null;
}

export async function setSetting(
  db: D1Database,
  key: string,
  value: string
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, unixepoch()) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()"
    )
    .bind(key, value)
    .run();
}

export async function deleteSetting(db: D1Database, key: string): Promise<void> {
  await db.prepare("DELETE FROM settings WHERE key = ?1").bind(key).run();
}

/** Short-TTL value in settings (JSON `{ v, exp }`). Returns null if missing/expired. */
export async function setEphemeralSetting(
  db: D1Database,
  key: string,
  value: string,
  ttlSeconds: number
): Promise<void> {
  const payload = JSON.stringify({
    v: value,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  });
  await setSetting(db, key, payload);
}

export async function consumeEphemeralSetting(
  db: D1Database,
  key: string
): Promise<string | null> {
  // Atomic consume: DELETE … RETURNING so concurrent readers cannot both win.
  const row = await db
    .prepare("DELETE FROM settings WHERE key = ?1 RETURNING value")
    .bind(key)
    .first<{ value: string }>();
  const raw = row?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { v?: string; exp?: number };
    if (typeof parsed.v !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed.v;
  } catch {
    return null;
  }
}
