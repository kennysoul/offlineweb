export interface Env {
  DB: D1Database;
  SESSION_SECRET: string;
  TOKEN_ENC_KEY: string;
  ORIGIN?: string;
}
