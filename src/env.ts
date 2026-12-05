export interface Env {
  DB: D1Database;
  SESSION_SECRET: string;
  TOKEN_ENC_KEY: string;
  ORIGIN?: string;
  /** Workers Static Assets binding (optional in unit tests). */
  ASSETS?: Fetcher;
}
