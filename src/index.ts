import { Hono } from "hono";
import type { Env } from "./env";

const app = new Hono<{ Bindings: Env }>();

app.get("/api/system/state", (c) => {
  return c.json({ state: "NEEDS_SETUP" });
});

export default app;
