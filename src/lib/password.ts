export const MIN_PASSWORD_LENGTH = 8;

export type PasswordValidationError =
  | "password_too_short"
  | "password_complexity";

/** Require 8+ chars with upper, lower, digit, and special character. */
export function validatePassword(
  password: string
): { ok: true } | { ok: false; error: PasswordValidationError } {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_short" };
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return { ok: false, error: "password_complexity" };
  }
  return { ok: true };
}
