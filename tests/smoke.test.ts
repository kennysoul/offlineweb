import { describe, it, expect } from "vitest";
import app from "../src/index";

describe("smoke test", () => {
  it("GET /api/system/state returns json containing state", async () => {
    const res = await app.request("/api/system/state");
    expect(res.status).toBe(200);
    const data = (await res.json()) as { state: string };
    expect(data).toHaveProperty("state");
  });
});
