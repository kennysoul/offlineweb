export const MIN_PASSWORD_LENGTH = 8;

export function validatePasswordLength(
  password: string
): { ok: true } | { ok: false; error: "password_too_short" } {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_short" };
  }
  return { ok: true };
}
