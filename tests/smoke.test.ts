import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { ensureSchema, testEnv } from "./helpers";

declare module "cloudflare:test" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}

describe("smoke test", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  it("GET /api/system/state returns json containing state", async () => {
    const res = await app.request("/api/system/state", {}, testEnv());
    expect(res.status).toBe(200);
    const data = (await res.json()) as { state: string };
    expect(data).toHaveProperty("state");
  });
});
