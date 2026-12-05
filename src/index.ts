import { Hono } from "hono";
import type { Env } from "./env";
import { getSystemState } from "./lib/system-state";
import setup from "./routes/setup";
import adminAuth from "./routes/admin-auth";
import adminPasskey from "./routes/admin-passkey";
import adminCookies from "./routes/admin-cookies";
import adminUsers from "./routes/admin-users";
import adminTasks from "./routes/admin-tasks";
import apiV1 from "./routes/api-v1";
import type { AdminVariables } from "./middleware/admin-session";
import type { ApiVariables } from "./middleware/api-token";

type AppVariables = AdminVariables & Partial<ApiVariables>;

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.get("/api/system/state", async (c) => {
  const state = await getSystemState(c.env.DB);
  return c.json(state);
});

app.route("/", setup);
app.route("/", adminAuth);
app.route("/", adminPasskey);
app.route("/", adminCookies);
app.route("/", adminUsers);
app.route("/", adminTasks);
app.route("/", apiV1);

export default app;
