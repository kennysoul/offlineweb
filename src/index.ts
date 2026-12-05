import { Hono } from "hono";
import type { Env } from "./env";
import { getSystemState } from "./lib/system-state";
import setup from "./routes/setup";
import adminAuth from "./routes/admin-auth";
import adminPasskey from "./routes/admin-passkey";
import adminCookies from "./routes/admin-cookies";
import type { AdminVariables } from "./middleware/admin-session";

const app = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

app.get("/api/system/state", async (c) => {
  const state = await getSystemState(c.env.DB);
  return c.json(state);
});

app.route("/", setup);
app.route("/", adminAuth);
app.route("/", adminPasskey);
app.route("/", adminCookies);

export default app;
