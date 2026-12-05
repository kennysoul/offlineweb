import type { Env } from "../env";
import {
  consumeEphemeralSetting,
  setEphemeralSetting,
} from "./settings";
import {
  isPasswordLoginEnabled,
  isPauthConfigured,
} from "./system-state";
import {
  authenticationOptionsJSON,
  randomChallenge,
  registrationOptionsJSON,
  verifyAuthentication as verifyAuthCrypto,
  verifyRegistration as verifyRegCrypto,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "./webauthn";

const CHALLENGE_TTL_SECONDS = 300;
const RP_NAME = "offlineweb";

export const PASSKEY_AUTH_ATTEMPT_COOKIE = "passkey_auth_attempt";

export function passkeyAttemptCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "Lax" as const,
    path: "/",
    maxAge: CHALLENGE_TTL_SECONDS,
  };
}

export type StoredPasskey = {
  id: string;
  admin_id: string;
  name: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: string | null;
  created_at?: number;
};

function challengeKey(kind: "reg" | "auth", subject: string): string {
  return `webauthn_challenge:${kind}:${subject}`;
}

export function resolveRp(env: Env, requestUrl: string): {
  rpID: string;
  origin: string;
} {
  if (env.ORIGIN) {
    try {
      const u = new URL(env.ORIGIN);
      return { rpID: u.hostname, origin: u.origin };
    } catch {
      // fall through
    }
  }
  const u = new URL(requestUrl);
  return { rpID: u.hostname, origin: u.origin };
}

export async function listPasskeysForAdmin(
  db: D1Database,
  adminId: string
): Promise<StoredPasskey[]> {
  const res = await db
    .prepare(
      "SELECT id, admin_id, name, credential_id, public_key, counter, transports, created_at FROM admin_passkeys WHERE admin_id = ?1 ORDER BY created_at ASC"
    )
    .bind(adminId)
    .all<StoredPasskey>();
  return res.results ?? [];
}

export async function createRegistrationOptions(
  env: Env,
  adminId: string,
  username: string,
  requestUrl: string
) {
  const { rpID } = resolveRp(env, requestUrl);
  const existing = await listPasskeysForAdmin(env.DB, adminId);
  const challenge = randomChallenge();
  await setEphemeralSetting(
    env.DB,
    challengeKey("reg", adminId),
    challenge,
    CHALLENGE_TTL_SECONDS
  );
  return registrationOptionsJSON({
    rpName: RP_NAME,
    rpID,
    userID: adminId,
    userName: username,
    challenge,
    excludeCredentialIds: existing.map((p) => p.credential_id),
  });
}

export async function verifyAndStoreRegistration(
  env: Env,
  adminId: string,
  requestUrl: string,
  response: RegistrationResponseJSON,
  name = ""
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const expectedChallenge = await consumeEphemeralSetting(
    env.DB,
    challengeKey("reg", adminId)
  );
  if (!expectedChallenge) {
    return { ok: false, error: "challenge_expired_or_missing" };
  }

  const { rpID, origin } = resolveRp(env, requestUrl);
  let reg;
  try {
    reg = await verifyRegCrypto({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
    });
  } catch {
    return { ok: false, error: "verification_failed" };
  }

  const id = crypto.randomUUID();
  const transports = reg.transports ? JSON.stringify(reg.transports) : null;

  await env.DB.prepare(
    `INSERT INTO admin_passkeys (id, admin_id, name, credential_id, public_key, counter, transports)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
  )
    .bind(id, adminId, name, reg.credentialId, reg.publicKey, reg.counter, transports)
    .run();

  return { ok: true, id };
}

export async function createAuthenticationOptions(
  env: Env,
  requestUrl: string
) {
  const { rpID } = resolveRp(env, requestUrl);
  const rows = await env.DB.prepare(
    "SELECT credential_id FROM admin_passkeys"
  ).all<{ credential_id: string }>();
  const passkeys = rows.results ?? [];
  if (passkeys.length === 0) {
    return { error: "no_passkeys" as const };
  }

  const attemptId = crypto.randomUUID();
  const challenge = randomChallenge();
  await setEphemeralSetting(
    env.DB,
    challengeKey("auth", attemptId),
    challenge,
    CHALLENGE_TTL_SECONDS
  );
  return {
    attemptId,
    options: authenticationOptionsJSON({
      rpID,
      challenge,
      allowCredentialIds: passkeys.map((p) => p.credential_id),
    }),
  };
}

export async function verifyAuthentication(
  env: Env,
  requestUrl: string,
  response: AuthenticationResponseJSON,
  attemptId: string
): Promise<{ ok: true; adminId: string } | { ok: false; error: string }> {
  if (!attemptId) {
    return { ok: false, error: "challenge_expired_or_missing" };
  }
  const expectedChallenge = await consumeEphemeralSetting(
    env.DB,
    challengeKey("auth", attemptId)
  );
  if (!expectedChallenge) {
    return { ok: false, error: "challenge_expired_or_missing" };
  }

  const passkey = await env.DB.prepare(
    "SELECT id, admin_id, credential_id, public_key, counter, transports FROM admin_passkeys WHERE credential_id = ?1"
  )
    .bind(response.id)
    .first<StoredPasskey>();

  if (!passkey) {
    return { ok: false, error: "unknown_credential" };
  }

  const { rpID, origin } = resolveRp(env, requestUrl);
  let auth;
  try {
    auth = await verifyAuthCrypto({
      response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      credentialPublicKey: passkey.public_key,
      counter: passkey.counter,
    });
  } catch {
    return { ok: false, error: "verification_failed" };
  }

  await env.DB.prepare(
    "UPDATE admin_passkeys SET counter = ?1 WHERE id = ?2"
  )
    .bind(auth.newCounter, passkey.id)
    .run();

  return { ok: true, adminId: passkey.admin_id };
}

/**
 * Delete a passkey if it does not remove the last available login method.
 */
export async function deletePasskeyForAdmin(
  db: D1Database,
  adminId: string,
  passkeyId: string
): Promise<"ok" | "not_found" | "cannot_remove_last_login_method"> {
  const row = await db
    .prepare(
      "SELECT id FROM admin_passkeys WHERE id = ?1 AND admin_id = ?2"
    )
    .bind(passkeyId, adminId)
    .first<{ id: string }>();
  if (!row) return "not_found";

  const countRow = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM admin_passkeys WHERE admin_id = ?1"
    )
    .bind(adminId)
    .first<{ n: number }>();
  const isLast = (countRow?.n ?? 0) <= 1;

  if (isLast) {
    const [passwordEnabled, pauthConfigured] = await Promise.all([
      isPasswordLoginEnabled(db),
      isPauthConfigured(db),
    ]);
    if (!passwordEnabled && !pauthConfigured) {
      return "cannot_remove_last_login_method";
    }
  }

  await db
    .prepare("DELETE FROM admin_passkeys WHERE id = ?1 AND admin_id = ?2")
    .bind(passkeyId, adminId)
    .run();
  return "ok";
}
