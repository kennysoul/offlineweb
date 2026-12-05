export interface Env {
  DB: D1Database;
  /**
   * Reserved / optional. Opaque D1-backed admin sessions do not use this yet.
   * May be required later if signed cookies are introduced.
   */
  SESSION_SECRET?: string;
  TOKEN_ENC_KEY: string;
  ORIGIN?: string;
  /** Workers Static Assets binding (optional in unit tests). */
  ASSETS?: Fetcher;
}
